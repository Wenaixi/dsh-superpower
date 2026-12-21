/**
 * @wenaixi/dsh-superpower — SkillContractChecker 深度契约治理模块
 *
 * 封装技能库内容契约治理：
 * 1. 相对引用死链扫描
 * 2. 资源引用契约与孤儿文件判定（两遍扫描，白名单豁免）
 * 3. 随包脚本裸调用守卫（必须带 bash/node 等前缀）
 * 4. 全仓无 Emoji / 图形状态符号硬扫描
 * 5. 随包 shell 脚本的 Shebang 与行尾自检
 * 6. 契约守卫可失败自检（证明规则真实生效）
 * 7. 客户端产物形态、单开关契约、样式注入与图标/卡片元数据契约
 * 8. 技能正文不得复活自建 HTTP 服务（可视化走宿主官方文档预览）
 *
 * 核心架构：
 * - Depth: 隐藏复杂的引用抽取、正则匹配、AST/语法校验与白名单判定，对外暴露统一自检方法；
 * - Locality: 所有内容合规性规则、豁免清单集中于此；
 * - Leverage: 支撑 verify.mjs 门禁并可直接供单元测试或外部 CI 调用；
 * - Test Surface: 接口直接作为测试表面，自检真实可失败。
 */

import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, extname, join, relative, resolve } from 'node:path'
import vm from 'node:vm'
import ts from 'typescript'
import { SkillDocument } from '../../lib/superpowers.js'

/** 解析客户端 JavaScript 源码为 TypeScript AST（纯内存，不执行、不落盘）。 */
function parseClientAst(source) {
  return ts.createSourceFile('client.js', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
}

/** 求值可静态确定的字符串字面量：普通字符串、无插值模板、括号表达式与常量 `+` 拼接。 */
function staticJsString(node) {
  if (node === undefined) return null
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text
  if (ts.isParenthesizedExpression(node)) return staticJsString(node.expression)
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = staticJsString(node.left)
    if (left === null) return null
    const right = staticJsString(node.right)
    return right === null ? null : left + right
  }
  return null
}

/**
 * 提取全部真实模块请求的静态实参（无法确定时为 null）。
 * 只认 AST CallExpression：注释、字符串里的 require 文本天然不会误报；
 * 支持无插值模板、括号表达式、常量拼接与简单 `const r = require` 别名。
 * 三种形态同属浏览器模块表请求，都必须收集：
 *   - require(...) 与别名 r(...)
 *   - 属性访问 require.resolve(...)（同样向模块表要模块）
 *   - 动态 import(...)（表达式是 ImportKeyword）
 */
function collectRequireSpecs(source) {
  const sf = parseClientAst(source)
  const aliases = new Set()
  const collectAliases = (node) => {
    if (
      ts.isVariableDeclaration(node)
      && ts.isIdentifier(node.name)
      && node.initializer
      && ts.isIdentifier(node.initializer)
      && node.initializer.text === 'require'
    ) {
      aliases.add(node.name.text)
    }
    ts.forEachChild(node, collectAliases)
  }
  collectAliases(sf)
  const specs = []
  const isRequireLike = (node) =>
    ts.isIdentifier(node) && (node.text === 'require' || aliases.has(node.text))
  const collectArgument = (node) => {
    specs.push(node.arguments.length > 0 ? staticJsString(node.arguments[0]) : null)
  }
  const visitCalls = (node) => {
    if (ts.isCallExpression(node)) {
      if (isRequireLike(node.expression)) {
        collectArgument(node)
      } else if (
        ts.isPropertyAccessExpression(node.expression)
        && node.expression.name.text === 'resolve'
        && isRequireLike(node.expression.expression)
      ) {
        collectArgument(node)
      } else if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        collectArgument(node)
      }
    }
    ts.forEachChild(node, visitCalls)
  }
  visitCalls(sf)
  return specs
}

function isCreateStyleElementCall(node) {
  return ts.isCallExpression(node)
    && ts.isPropertyAccessExpression(node.expression)
    && node.expression.name.text === 'createElement'
    && node.arguments.length > 0
    && staticJsString(node.arguments[0]) === 'style'
}

function isFunctionLikeNode(node) {
  return ts.isArrowFunction(node)
    || ts.isFunctionExpression(node)
    || ts.isFunctionDeclaration(node)
    || ts.isMethodDeclaration(node)
}

/** 校验单个 ctx.effect(callback) 是否真实完成样式节点创建、标记、注入并在 disposer 内回收。 */
function analyzeStyleEffect(callback) {
  const bodyNodes = []
  const collectBody = (node) => {
    if (isFunctionLikeNode(node)) return
    bodyNodes.push(node)
    ts.forEachChild(node, collectBody)
  }
  if (ts.isBlock(callback.body)) ts.forEachChild(callback.body, collectBody)
  else if (!isFunctionLikeNode(callback.body)) collectBody(callback.body)

  const names = new Set()
  for (const node of bodyNodes) {
    if (
      ts.isVariableDeclaration(node)
      && ts.isIdentifier(node.name)
      && node.initializer
      && isCreateStyleElementCall(node.initializer)
    ) {
      names.add(node.name.text)
    }
    if (
      ts.isBinaryExpression(node)
      && node.operatorToken.kind === ts.SyntaxKind.EqualsToken
      && ts.isIdentifier(node.left)
      && isCreateStyleElementCall(node.right)
    ) {
      names.add(node.left.text)
    }
  }
  if (names.size === 0) {
    return {
      ok: false,
      issues: [
        "缺少 createElement('style') 的样式节点创建",
        '缺少宿主认的标记对 data-plugin(owner) + data-path(path)，宿主无法定位并回收该节点',
        '缺少 head.appendChild 的样式注入',
        'disposer 内未删除自己的样式节点（.remove()），卸载后节点会残留',
      ],
    }
  }

  const disposers = []
  if (!ts.isBlock(callback.body) && isFunctionLikeNode(callback.body)) disposers.push(callback.body)
  for (const node of bodyNodes) {
    if (ts.isReturnStatement(node) && node.expression && isFunctionLikeNode(node.expression)) {
      disposers.push(node.expression)
    }
  }

  let best = null
  for (const name of names) {
    const nameIssues = []
    const hasDataset = (attr) => bodyNodes.some((node) =>
      ts.isBinaryExpression(node)
      && node.operatorToken.kind === ts.SyntaxKind.EqualsToken
      && ts.isPropertyAccessExpression(node.left)
      && node.left.name.text === attr
      && ts.isPropertyAccessExpression(node.left.expression)
      && node.left.expression.name.text === 'dataset'
      && ts.isIdentifier(node.left.expression.expression)
      && node.left.expression.expression.text === name,
    )
    const hasSetAttribute = (attr) => bodyNodes.some((node) =>
      ts.isCallExpression(node)
      && ts.isPropertyAccessExpression(node.expression)
      && node.expression.name.text === 'setAttribute'
      && ts.isIdentifier(node.expression.expression)
      && node.expression.expression.text === name
      && node.arguments.length >= 1
      && staticJsString(node.arguments[0]) === attr,
    )
    const hasPlugin = hasDataset('plugin') || hasSetAttribute('data-plugin')
    const hasPath = hasDataset('path') || hasSetAttribute('data-path')
    if (!hasPlugin || !hasPath) {
      nameIssues.push('缺少宿主认的标记对 data-plugin(owner) + data-path(path)，宿主无法定位并回收该节点')
    }
    const hasAppend = bodyNodes.some((node) =>
      ts.isCallExpression(node)
      && ts.isPropertyAccessExpression(node.expression)
      && node.expression.name.text === 'appendChild'
      && ts.isPropertyAccessExpression(node.expression.expression)
      && node.expression.expression.name.text === 'head'
      && node.arguments.some((arg) => ts.isIdentifier(arg) && arg.text === name),
    )
    if (!hasAppend) nameIssues.push('缺少 head.appendChild 的样式注入')
    const removes = disposers.some((fn) => {
      let found = false
      const visit = (node) => {
        if (found) return
        if (
          ts.isCallExpression(node)
          && ts.isPropertyAccessExpression(node.expression)
          && node.expression.name.text === 'remove'
          && ts.isIdentifier(node.expression.expression)
          && node.expression.expression.text === name
        ) {
          found = true
          return
        }
        ts.forEachChild(node, visit)
      }
      if (fn.body) visit(fn.body)
      return found
    })
    if (!removes) nameIssues.push('disposer 内未删除自己的样式节点（.remove()），卸载后节点会残留')
    if (best === null || nameIssues.length < best.length) best = nameIssues
  }
  return { ok: best.length === 0, issues: best }
}

export class SkillContractChecker {
  constructor(rootDir) {
    this.rootDir = rootDir
    this.skillDir = join(rootDir, 'skills')
  }

  // -------------------------------------------------------------------------
  // 白名单豁免清单（集中管理，内聚于契约模块）
  // -------------------------------------------------------------------------

  static REFERENCE_EXEMPT = new Set([
    'skills/brainstorming/visual-companion.md',
    'skills/diagnosing-superpowers/prompts/scrub.md',
    'skills/diagnosing-superpowers/references/github-issues.md',
    'skills/diagnosing-superpowers/templates/bundle-README.md',
    'skills/systematic-debugging/test-pressure-2.md',
    'skills/writing-skills/SKILL.md',
  ])

  static ORPHAN_EXEMPT = new Set([
    'skills/brainstorming/spec-document-reviewer-prompt.md',
    'skills/systematic-debugging/test-pressure-1.md',
    'skills/systematic-debugging/test-pressure-2.md',
    'skills/systematic-debugging/test-pressure-3.md',
    'skills/systematic-debugging/test-academic.md',
    'skills/systematic-debugging/CREATION-LOG.md',
  ])

  static HOST_DOCS = new Set(['SKILL.md', 'AGENTS.md', 'CLAUDE.md', 'TODO.md', 'README.md'])
  static RESOURCE_SUBS = ['references', 'prompts', 'templates', 'scripts', 'examples', '']

  static BARE_CALL_EXEMPT = new Set(['skills/writing-skills/SKILL.md'])

  /** 技能正文里禁止再出现的自建服务痕迹：可视化已改走宿主官方文档预览。 */
  static FORBIDDEN_SERVICE_MARKERS = ['start-server.sh', 'stop-server.sh', 'server.cjs', 'helper.js']

  /**
   * 本仓允许引用的宿主样式令牌（var(--dsw-*)）。
   *
   * 清单逐项对照官方 DSH 源码 packages/client/ui-theme/src/styles 的令牌定义核实过。
   * 浏览器对未定义的 var() 不会报错，只会把整条声明当无效丢弃，样式静默退回默认值；
   * 因此新增令牌前必须先去宿主主题 CSS 确认它真实存在，再刻意加进本清单。
   */
  static ALLOWED_DSW_TOKENS = new Set([
    '--dsw-alias-border-l2',
    '--dsw-alias-label-primary',
    '--dsw-alias-label-secondary',
    '--dsw-alias-label-tertiary',
    '--dsw-alias-state-error-primary',
    '--dsw-font-s-14',
    '--dsw-font-s-strong-14',
    '--dsw-font-xs-13',
    '--dsw-font-xs-strong-13',
    '--dsw-font-xxs-12',
    '--dsw-font-xxxs-11',
    '--dsw-radius-md',
  ])

  static SYMBOL_PATTERN = /[\u2700-\u27BF\u2600-\u26FF\u2300-\u23FF\u2B50-\u2B55\u{1F300}-\u{1FAFF}]/u

  // -------------------------------------------------------------------------
  // 提取器与自检
  // -------------------------------------------------------------------------

  static extractLinkTargets(stripped) {
    const links = []
    // 两种 Markdown 链接形式都要抽取：普通 [x](path) 与尖括号 [x](<path with spaces>)。
    // 不能用反向引用把开头的 (<?) 与结尾配对：尖括号形式的结尾是 '>' 而不是 '<'，
    // 那样写会让 [a](<references/foo bar.md>) 永远抽不到，死链检查与孤儿判定都失明。
    const re = /\[[^\]]*\]\((?:<([^>]+)>|([^\s)]+))(?:\s+["'][^"']*["'])?\)/g
    let m
    while ((m = re.exec(stripped)) !== null) {
      const t = m[1] ?? m[2]
      if (!/^(https?:|mailto:|#)/.test(t)) links.push(t)
    }
    return links
  }

  static extractRefs(mdContent) {
    const stripped = mdContent.replace(/```[\s\S]*?```/g, '')
    const refs = new Set()
    for (const t of SkillContractChecker.extractLinkTargets(stripped)) refs.add(t)

    const tickPathRe = /`((?:references|scripts|prompts|templates|examples)\/[\w./-]+)`/g
    let m
    while ((m = tickPathRe.exec(stripped)) !== null) refs.add(m[1])

    const tickBareRe = /`([\w.-]+\.(?:md|js|ts|cjs|sh|html))`/g
    while ((m = tickBareRe.exec(stripped)) !== null) refs.add(m[1])
    return [...refs]
  }

  /**
   * README 语言面契约：README.md 默认英文（正文不得含中文标题），
   * README.zh.md 为中文版，两者顶部都有互跳链接。
   */
  checkReadmeLanguage() {
    const issues = []
    const read = (rel) => {
      try { return readFileSync(join(this.rootDir, rel), 'utf8') } catch { return '' }
    }
    const en = read('README.md')
    const zh = read('README.zh.md')
    if (!en) issues.push('README.md 缺失')
    // 标题行扫描在剥离代码块之后进行：README 内嵌的 bash/JS 代码块常以 # 开头，
    // 不剥离会把代码块误判为 Markdown 标题。
    const stripCode = (s) => s.replace(/```[\s\S]*?```/g, '')
    if (/(?:^|\n)#{1,6}\s+.*[\u4e00-\u9fa5]/m.test(stripCode(en))) {
      issues.push('README.md 含中文标题，默认文档应为英文')
    }
    if (!zh) issues.push('README.zh.md 缺失')
    if (en && !en.includes('[中文](./README.zh.md)')) issues.push('README.md 缺少指向 README.zh.md 的切换链接')
    if (zh && !zh.includes('[English](./README.md)')) issues.push('README.zh.md 缺少指向 README.md 的切换链接')
    return issues
  }

  /**
   * 技能文件双语契约：每个技能目录的 SKILL.md 必须同时声明英文 description 与中文
   * description_zh；英文描述带 "Superpower Skill: " 前缀且不含中文，中文描述带
   * "Superpower Skill：" 前缀且含中文；frontmatter.name 与目录名一致。
   */
  async checkBilingualPairing(dir = this.skillDir) {
    const issues = []
    const entries = await readdir(dir, { withFileTypes: true })
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue
      const skillDir = join(dir, entry.name)
      const zhPath = join(skillDir, 'SKILL.md')
      if (!existsSync(zhPath)) {
        issues.push('技能 ' + entry.name + ' 缺少 SKILL.md')
        continue
      }
      let doc
      try {
        doc = await SkillDocument.fromFile(zhPath)
      } catch {
        issues.push('技能 ' + entry.name + ' 的 SKILL.md frontmatter 无法解析')
        continue
      }
      if (doc.name !== entry.name) {
        issues.push('技能 ' + entry.name + ' 的 frontmatter.name 与目录名不一致: ' + doc.name)
      }
      if (!doc.description || !doc.description.startsWith('Superpower Skill: ')) {
        issues.push('技能 ' + entry.name + ' 的英文描述（description）缺少 "Superpower Skill: " 前缀')
      }
      if (/[\u4e00-\u9fff]/.test(doc.description || '')) {
        issues.push('技能 ' + entry.name + ' 的英文描述包含中文')
      }
      const descZh = typeof doc.rawFrontmatterData['description_zh'] === 'string'
        ? doc.rawFrontmatterData['description_zh']
        : ''
      if (!descZh || !descZh.startsWith('Superpower Skill：')) {
        issues.push('技能 ' + entry.name + ' 的中文描述（description_zh）缺少 "Superpower Skill：" 前缀')
      }
      if (!/[\u4e00-\u9fff]/.test(descZh)) {
        issues.push('技能 ' + entry.name + ' 的中文描述不含中文')
      }
    }
    return issues
  }

  async assertGuardCanFail() {
    // 1. extractRefs 自检
    const sample = '见 [a](../using-superpowers/references/dsh-tools.md)。先读 `references/context-safety.md` 与 `implementer-prompt.md`，再 `bash scripts/review-package x`。'
    const refs = SkillContractChecker.extractRefs(sample)
    if (!refs.includes('../using-superpowers/references/dsh-tools.md')) throw new Error('link form not extracted')
    if (!refs.includes('references/context-safety.md')) throw new Error('tick-path form not extracted')
    if (!refs.includes('implementer-prompt.md')) throw new Error('tick-bare form not extracted')
    const fenced = '```bash\nscripts/tool.sh\n```'
    if (SkillContractChecker.extractRefs(fenced).length !== 0) throw new Error('fenced example leaked into refs')
    // 尖括号形式 [x](<path with spaces>)：反向引用写法会漏掉它，必须单独钉住。
    const angle = SkillContractChecker.extractLinkTargets('见 [a](<references/foo bar.md>)。')
    if (!angle.includes('references/foo bar.md')) throw new Error('angle-bracket link form not extracted')

    // 2/3. 用临时夹具调用真实 checkResourceRefs 与 checkBareScriptCalls 验证可失败
    const tmp = await mkdtemp(join(tmpdir(), 'sp-guard-'))
    try {
      await mkdir(join(tmp, 'skills', 'demo', 'references'), { recursive: true })
      await writeFile(
        join(tmp, 'skills', 'demo', 'SKILL.md'),
        '---\nname: demo\ndescription: demo\n---\n见 [real](references/real.md)。正文提及 ghost.md。\n',
      )
      await writeFile(join(tmp, 'skills', 'demo', 'references', 'real.md'), '# real\n')
      await writeFile(join(tmp, 'skills', 'demo', 'ghost.md'), '# ghost\n')
      await writeFile(
        join(tmp, 'skills', 'demo', 'bare.md'),
        '执行 `scripts/task-start PLAN_FILE 1`\n',
      )
      await writeFile(
        join(tmp, 'skills', 'demo', 'prefixed.md'),
        '运行 `bash scripts/task-done PLAN_FILE 1 0`\n',
      )
      const checker = new SkillContractChecker(tmp)
      const refs = await checker.checkResourceRefs()
      if (!refs.orphans.includes('skills/demo/ghost.md')) {
        throw new Error('orphan guard cannot fail: 未被真实引用的 ghost.md 必须列为孤儿')
      }
      if (refs.orphans.includes('skills/demo/references/real.md')) {
        throw new Error('orphan guard false positive: 真实引用 real.md 被当成孤儿')
      }
      if (refs.missing.length !== 0) {
        throw new Error('orphan guard self-check unexpected missing: ' + JSON.stringify(refs.missing))
      }
      const bare = await checker.checkBareScriptCalls()
      if (!bare.some((b) => b.file === 'skills/demo/bare.md' && b.call.includes('scripts/task-start'))) {
        throw new Error('bare-call guard cannot fail: 裸调用 scripts/task-start 未检出')
      }
      if (bare.some((b) => b.file === 'skills/demo/prefixed.md')) {
        throw new Error('bare-call guard mis-flagged prefixed call')
      }
    } finally {
      await rm(tmp, { recursive: true, force: true }).catch(() => {})
    }

    // 盲区补钉 2：豁免清单与消费方引用的同一份（改错豁免集必须红）
    if (!SkillContractChecker.BARE_CALL_EXEMPT.has('skills/writing-skills/SKILL.md')) {
      throw new Error('BARE_CALL_EXEMPT 契约漂移')
    }
    if (!SkillContractChecker.FORBIDDEN_SERVICE_MARKERS.includes('server.cjs')) {
      throw new Error('FORBIDDEN_SERVICE_MARKERS 契约漂移')
    }

    // 盲区补钉 3：tick-path 六前缀与 tick-bare 扩展名全集——只测过 references/ 与 .md
    const tickPathScripts = '先读 `scripts/foo`'
    const refsOfTickPath = SkillContractChecker.extractRefs(tickPathScripts)
    if (!refsOfTickPath.includes('scripts/foo')) throw new Error('tick-path scripts/ 前缀未提取')
    const tickBareSh = '再跑 `helper.sh`'
    const refsOfBareSh = SkillContractChecker.extractRefs(tickBareSh)
    if (!refsOfBareSh.includes('helper.sh')) throw new Error('tick-bare .sh 扩展名未提取')

    // 盲区补钉 4：诊断工作区隐私契约必须能失败（缺 0700/0600/清理指引时不得假绿）
    if (SkillContractChecker.diagnosingWorkspaceIssues('plain text with no hygiene').length === 0) {
      throw new Error('diagnosing workspace guard cannot fail')
    }
  }

  /**
   * 诊断工作区隐私契约：未脱敏的会话材料落在 ~/.superpowers 时，
   * 必须给出完整的一套平台隐私手段，且交付报告时给出清理指引：
   * - POSIX：umask 077 + 目录 0700 + 文件 0600；
   * - Windows：icacls + /inheritance:r + /grant:r（chmod 在 Windows 上不改 ACL）。
   * 半套组合（只有 icacls 没有去继承、只有 chmod 没有 0700）不算通过。
   *
   * 会话原文（首条提示词、绝对路径、逐行证据）只在第 6 步导出的 bundle 副本里
   * 经过脱敏；多用户机器上默认权限会让同机他人读到它，且材料长期留存。
   *
   * @param {string} text SKILL.md 内容
   * @returns {string[]} 违例清单，为空表示通过
   */
  static diagnosingWorkspaceIssues(text) {
    if (typeof text !== 'string' || text === '') return ['SKILL.md 内容为空，无法判定诊断工作区隐私契约']
    const issues = []
    const posix = {
      umask: /umask\s+0?77/.test(text),
      dir: /0700/.test(text),
      file: /0600/.test(text),
    }
    const windows = {
      icacls: /icacls/.test(text),
      inheritance: /\/inheritance:r/.test(text),
      grant: /\/grant:r/.test(text),
    }
    const posixComplete = posix.umask && posix.dir && posix.file
    const windowsComplete = windows.icacls && windows.inheritance && windows.grant
    if (!posixComplete && !windowsComplete) {
      if (!posix.umask) issues.push('未用 umask 077 创建私有工作区')
      if (!posix.dir) issues.push('未声明工作区目录权限 0700')
      if (!posix.file) issues.push('未声明 case/report 等工作区文件权限 0600')
      if (!windows.icacls) {
        issues.push('Windows 未用 icacls 收紧工作区 ACL')
      } else {
        if (!windows.inheritance) issues.push('icacls 未去除继承权限（/inheritance:r）')
        if (!windows.grant) issues.push('icacls 未显式授予当前用户权限（/grant:r）')
      }
    }
    if (!/rm -rf/.test(text) && !/Remove-Item/.test(text)) {
      issues.push('交付报告时未给出工作区清理指引（rm -rf / Remove-Item <workspace>）')
    }
    return issues
  }

  /**
   * 读取 diagnosing-superpowers 技能并校验隐私工作区契约。
   * @returns {Promise<string[]>} 违例清单，为空表示通过
   */
  async checkDiagnosingWorkspaceHygiene() {
    const file = join(this.skillDir, 'diagnosing-superpowers', 'SKILL.md')
    try {
      return SkillContractChecker.diagnosingWorkspaceIssues(await readFile(file, 'utf8'))
    } catch {
      return ['缺少 skills/diagnosing-superpowers/SKILL.md']
    }
  }

  // -------------------------------------------------------------------------
  // 1. 相对链接死链检查
  // -------------------------------------------------------------------------

  async checkRelativeLinks(dir = this.skillDir) {
    const deadLinks = []
    const walk = async (d) => {
      const list = await readdir(d, { withFileTypes: true })
      for (const item of list) {
        const full = join(d, item.name)
        if (item.isDirectory()) {
          await walk(full)
        } else if (item.name.endsWith('.md')) {
          const content = await readFile(full, 'utf8')
          const stripped = content.replace(/```[\s\S]*?```/g, '')
          const targets = SkillContractChecker.extractLinkTargets(stripped)
          for (const target of targets) {
            const clean = target.replace(/#.*$/, '')
            if (!clean) continue
            const resolved = resolve(d, clean)
            try {
              await stat(resolved)
            } catch {
              deadLinks.push({ file: relative(this.rootDir, full), target, resolved: relative(this.rootDir, resolved) })
            }
          }
        }
      }
    }
    await walk(dir)
    return deadLinks
  }

  // -------------------------------------------------------------------------
  // 2. 资源契约与孤儿文件检查
  // -------------------------------------------------------------------------

  async #resolveRefInSkill(fileDir, ref) {
    const exists = (p) => stat(p).then(() => true).catch(() => false)
    if (ref.startsWith('../')) {
      const p = resolve(fileDir, ref)
      return { hostDoc: false, resolved: (await exists(p)) ? p : null }
    }
    const base = ref.split('/').pop() || ref
    if (SkillContractChecker.HOST_DOCS.has(base)) return { hostDoc: true, resolved: null }

    let d = fileDir
    let root = fileDir
    while (true) {
      if (await exists(join(d, 'SKILL.md'))) {
        root = d
        break
      }
      const parent = dirname(d)
      if (parent === d) break
      d = parent
    }
    for (const sub of SkillContractChecker.RESOURCE_SUBS) {
      const p = sub ? join(root, sub, ref) : join(root, ref)
      if (await exists(p)) return { hostDoc: false, resolved: p }
    }
    return { hostDoc: false, resolved: null }
  }

  async checkResourceRefs(dir = this.skillDir) {
    const missing = []
    const orphans = []
    const referenced = new Set()

    const walk = async (d) => {
      const list = await readdir(d, { withFileTypes: true })
      for (const item of list) {
        const full = join(d, item.name)
        const rel = relative(this.rootDir, full).replace(/\\/g, '/')
        if (item.isDirectory()) {
          await walk(full)
        } else if (item.name.endsWith('.md')) {
          const content = await readFile(full, 'utf8')
          for (const ref of SkillContractChecker.extractRefs(content)) {
            const clean = ref.replace(/#.*$/, '').trim()
            if (!clean) continue
            const target = await this.#resolveRefInSkill(d, clean)
            if (target.hostDoc) continue
            if (target.resolved === null) {
              // 豁免文件里的示意引用不报缺失，但其中真实存在的引用仍要计入 referenced。
              if (!SkillContractChecker.REFERENCE_EXEMPT.has(rel)) missing.push({ file: rel, ref })
              continue
            }
            referenced.add(resolve(target.resolved))
          }
        }
      }
    }
    await walk(dir)

    const collectAll = async (d) => {
      const list = await readdir(d, { withFileTypes: true })
      for (const item of list) {
        const full = join(d, item.name)
        const rel = relative(this.rootDir, full).replace(/\\/g, '/')
        if (item.isDirectory()) await collectAll(full)
        else if (item.name === 'SKILL.md') continue
        else if (item.name.endsWith('.md') && !referenced.has(resolve(full)) && !SkillContractChecker.ORPHAN_EXEMPT.has(rel)) {
          orphans.push(rel)
        }
      }
    }
    await collectAll(dir)

    return { missing, orphans }
  }

  // -------------------------------------------------------------------------
  // 3. 随包脚本调用守卫（必须带 bash/node 等前缀）
  // -------------------------------------------------------------------------

  async checkBareScriptCalls(dir = this.skillDir) {
    const bareCalls = []
    const bareCallRe = /`(?:..\/)?[a-z0-9-]+\/scripts\/[^`]*`|`scripts\/[^`]*`/g

    const walk = async (d) => {
      const list = await readdir(d, { withFileTypes: true })
      for (const item of list) {
        if (item.name.startsWith('.')) continue
        const full = join(d, item.name)
        if (item.isDirectory()) {
          await walk(full)
        } else if (item.name.endsWith('.md')) {
          const relPath = relative(this.rootDir, full).replace(/\\/g, '/')
          if (SkillContractChecker.BARE_CALL_EXEMPT.has(relPath)) continue
          const content = await readFile(full, 'utf8')
          const stripped = content.replace(/```[\s\S]*?```/g, '')
          for (const m of [...stripped.matchAll(bareCallRe)]) {
            bareCalls.push({ file: relPath, call: m[0] })
          }
        }
      }
    }
    await walk(dir)
    return bareCalls
  }

  // -------------------------------------------------------------------------
  // 4. 全仓无 Emoji / 图形状态符号硬扫描
  // -------------------------------------------------------------------------

  async checkSymbols(targets) {
    const violations = []
    const scanFile = async (filePath) => {
      const content = await readFile(filePath, 'utf8')
      const lines = content.split('\n')
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i]
        if (SkillContractChecker.SYMBOL_PATTERN.test(line)) {
          const match = line.match(SkillContractChecker.SYMBOL_PATTERN)
          violations.push({
            file: relative(this.rootDir, filePath),
            line: i + 1,
            char: match[0],
            code: '0x' + match[0].codePointAt(0).toString(16),
            text: line.trim().slice(0, 80),
          })
        }
      }
    }

    const scanDir = async (d) => {
      const list = await readdir(d, { withFileTypes: true })
      for (const item of list) {
        if (item.name.startsWith('.') || item.name === 'node_modules') continue
        const full = join(d, item.name)
        if (item.isDirectory()) await scanDir(full)
        else await scanFile(full)
      }
    }

    for (const target of targets) {
      const full = join(this.rootDir, target)
      try {
        const st = await stat(full)
        if (st.isDirectory()) await scanDir(full)
        else await scanFile(full)
      } catch {
        // 目标不存在则跳过
      }
    }

    return violations
  }

  // -------------------------------------------------------------------------
  // 5. 客户端半侧产物形态与命名空间一致性自检
  // -------------------------------------------------------------------------

  /**
   * 校验浏览器半侧产物：语法合法、形态为官方 CJS factory、命名空间与 patch 逐字一致。
   *
   * 这三项都是静默失效源：语法错则面板整个不加载；写成 ESM 则 factory 抛错被吞掉，
   * 页面照常显示只是没有面板；命名空间错位则 configForms.get 返回 undefined，
   * 开关点击无任何反应。三者都不产生可见报错，只能靠门禁守住。
   *
   * @returns 每项检查的成败与失败原因
   */
  checkClientArtifact() {
    const results = []
    const record = (file, ok, error) => results.push({ file, ok, error })
    const clientRel = 'lib/client.js'
    const sourceRel = 'src/client.js'
    const patchRel = 'cordis.patch.yml'

    let source = null
    try {
      source = readFileSync(join(this.rootDir, clientRel), 'utf8')
    } catch (err) {
      record(clientRel, false, '读取失败: ' + (err?.message ?? String(err)))
      return results
    }

    // (1) 语法合法性（纯内存解析，彻底免疫沙箱管道 EPERM）
    try {
      new vm.Script(source, { filename: clientRel })
      record(clientRel, true)
    } catch (err) {
      record(clientRel, false, '语法校验失败: ' + (err?.message ?? String(err)))
    }

    // (2) 官方 CJS factory 形态：必须是 ModuleLoader.load + factory，且不得写成 ESM
    const shapeIssues = []
    if (!source.includes('__ModuleLoader__.load(')) shapeIssues.push('缺少 __ModuleLoader__.load(')
    if (!/factory\s*:\s*\(/.test(source)) shapeIssues.push('缺少 factory 形参')
    if (/^[ ]*import[ (]/m.test(source)) shapeIssues.push('顶层出现 ESM import')
    if (/^[ ]*export[ (]/m.test(source)) shapeIssues.push('顶层出现 ESM export')
    if (shapeIssues.length > 0) {
      record(sourceRel, false, shapeIssues.join('；'))
    } else {
      record(sourceRel, true)
    }

    // (3) settings 命名空间与 cordis.patch.yml 的条目 id 逐字一致
    const declared = source.match(/var[ ]+SETTINGS_NAMESPACE[ ]*=[ ]*'([^']+)'/)
    if (declared === null) {
      record(sourceRel, false, '未找到 SETTINGS_NAMESPACE 声明')
      return results
    }
    let patch
    try {
      patch = readFileSync(join(this.rootDir, patchRel), 'utf8')
    } catch (err) {
      record(patchRel, false, '读取失败: ' + (err?.message ?? String(err)))
      return results
    }
    const patched = patch.match(/^\s*-\s+id:\s*(\S+)\s*$/m)
    if (patched === null) {
      record(patchRel, false, '未找到顶层 - id: 条目')
    } else if (patched[1] !== declared[1]) {
      record(patchRel, false, `条目 id "${patched[1]}" 与客户端 SETTINGS_NAMESPACE "${declared[1]}" 不一致`)
    } else {
      record(patchRel, true)
    }

    // (4) 样式节点创建/标记/appendChild/disposer 全部收敛到 styleContractIssues 的 AST 唯一出口。
    const styleIssues = [...SkillContractChecker.styleContractIssues(source)]
    if (/--dsw-static-/.test(source)) {
      styleIssues.push('样式引用了 --dsw-static-* 原始色板，将与主题脱钩')
    }
    if (styleIssues.length > 0) {
      record(sourceRel, false, styleIssues.join('；'))
    } else {
      record(sourceRel, true, '样式注入契约齐全')
    }

    // (4.5) 界面文案必须全部经 t() 取词，且已废弃的元信息栏彻底清除。
    const i18nIssues = []
    if (source.includes('spSwMeta') || source.includes('spSwMetaItem')) {
      i18nIssues.push('已废弃的元信息栏 spSwMeta 仍残留，应彻底删除')
    }
    // (4.6) 语言切换契约：三段式 SegmentedControl（中文 / English / 跟随宿主自动）。
    //       readLanguage 必须保留三态（undefined = 跟随宿主，不得折叠为 zh）；
    //       auto 段必须常驻且写 unset；set 写入 zh/en；静默失败防御保留；不得退回旧单按钮或双按钮形态。
    if (!source.includes('h(P.SegmentedControl')) {
      i18nIssues.push('语言切换必须使用三段式 SegmentedControl')
    }
    if (!source.includes("value: 'zh'") || !source.includes("value: 'en'") || !source.includes("value: 'auto'")) {
      i18nIssues.push('语言切换选项必须包含 zh、en、auto 三段')
    }
    if (!source.includes("op: 'unset', path: [LANGUAGE_FIELD]")) {
      i18nIssues.push('auto（跟随宿主）选项必须提交 unset 操作')
    }
    if (!source.includes("t('langTitle')")) {
      i18nIssues.push("语言切换缺少 t('langTitle') 取词调用")
    }
    for (const key of ['langTitle', 'langZh', 'langEn', 'langAuto', 'langUnsetHint']) {
      const declared = (source.match(new RegExp(key + ": '", 'g')) || []).length
      if (declared < 2) {
        i18nIssues.push('键 ' + key + ' 未在 zh/en 两本字典同时声明（当前 ' + declared + ' 处）')
      }
    }
    if (!source.includes("className: 'spSwLangBar'")) {
      i18nIssues.push('面板缺少顶部全局语言栏 spSwLangBar')
    }
    if (!source.includes("spSwLangFailure") || !source.includes("failures['language']")) {
      i18nIssues.push("语言栏缺少对 failures['language'] 失败状态的渲染（spSwLangFailure），存在静默失败风险")
    }
    if (!source.includes("console.error('[dsh-superpower] form.mutate failed:'")) {
      i18nIssues.push("submit 失败分支缺少控制台堆栈输出（console.error('[dsh-superpower] form.mutate failed:')），违反防静默失败纪律")
    }
    if (source.includes('spSwLangBtn') || /SP_LANG_ZH|SP_LANG_EN/.test(source)) {
      i18nIssues.push('仍保留旧版单按钮 spSwLangBtn 或目标语言字面量常量，应彻底清理')
    }
    if (/aria-pressed/.test(source)) {
      i18nIssues.push('存在已废弃的双按钮语言切换形态（aria-pressed）')
    }
    if (/value\[LANGUAGE_FIELD\] === 'en' \? 'en' : 'zh'/.test(source)) {
      i18nIssues.push('readLanguage 仍将未配置态折叠为 zh，必须返回 undefined（跟随宿主）')
    }
    const bareEnDesc = /h('p', { className: 'spSwDesc' }, skill.descriptionEn)/.exec(source)
    if (bareEnDesc !== null) {
      i18nIssues.push('面板渲染路径直接输出裸英文描述，必须经 skillText() 取词')
    }
    if (i18nIssues.length > 0) {
      record(sourceRel, false, i18nIssues.join('；'))
    } else {
      record(sourceRel, true, '界面文案全部经 t() 取词')
    }

    // (5) 图标与卡片元数据契约。dsh-app-boot 的 readPluginMeta 在 iconOf 抛错时
    //     只把错误塞进 meta.error，插件仍算「已安装」，但卡片标题描述图标三者全空，
    //     安装与启动日志都不会报——故只能静态断言。
    const manifestRel = 'package.json'
    let manifest
    try {
      manifest = JSON.parse(readFileSync(join(this.rootDir, manifestRel), 'utf8'))
    } catch (err) {
      record(manifestRel, false, '解析失败: ' + (err?.message ?? String(err)))
      return results
    }

    const metaIssues = []
    const icon = typeof manifest.icon === 'string' ? manifest.icon : ''
    const lowerExt = extname(icon).toLowerCase()
    if (icon === '') {
      metaIssues.push('未声明 icon')
    } else if (/^[A-Za-z][A-Za-z\d+.-]*:/.test(icon) || icon.startsWith('/') || /^[A-Za-z]:/.test(icon)) {
      metaIssues.push('icon 必须是包内相对路径，当前 ' + icon)
    } else if (!['.svg', '.png', '.jpg', '.jpeg', '.webp'].includes(lowerExt)) {
      metaIssues.push('icon 格式须为 SVG/PNG/JPEG/WebP，当前 ' + icon)
    } else if (!existsSync(join(this.rootDir, icon))) {
      metaIssues.push('icon 文件缺失 ' + icon)
    } else if (statSync(join(this.rootDir, icon)).size > 256 * 1024) {
      metaIssues.push('icon 超过 256 KiB 上限')
    } else {
      // files 里的条目不带 "./" 前缀，而 manifest.icon 通常写 "./icon.png"，
      // 直接字符串比较会误判，故统一去掉前缀后再比。
      const strip = (value) => value.replace(/^\.\//, '').replace(/\\/g, '/')
      const iconPath = strip(icon)
      const dirPath = iconPath.slice(0, iconPath.lastIndexOf('/') + 1)
      const allowed = (manifest.files ?? []).map((entry) => strip(String(entry)))
      if (!allowed.some((entry) => entry === iconPath || entry === dirPath)) {
        metaIssues.push('files 未放行 ' + icon + '，打包后图标会缺失')
      }
    }
    const manifestExports = manifest.exports ?? {}
    if (!manifestExports['./package.json']) {
      metaIssues.push("exports 未放行 './package.json'，卡片元数据读取会被拒")
    }
    if (!manifestExports['./locale/*.json']) {
      metaIssues.push("exports 未放行 './locale/*.json'，本地化标题描述读不到")
    }
    for (const locale of ['en.json', 'zh.json']) {
      const localeRel = 'locale/' + locale
      if (!existsSync(join(this.rootDir, localeRel))) {
        metaIssues.push('缺少 ' + localeRel)
        continue
      }
      let parsed
      try {
        parsed = JSON.parse(readFileSync(join(this.rootDir, localeRel), 'utf8'))
      } catch (err) {
        metaIssues.push(localeRel + ' 解析失败: ' + (err?.message ?? String(err)))
        continue
      }
      for (const field of ['title', 'description']) {
        if (typeof parsed.meta?.[field] !== 'string' || parsed.meta[field].trim() === '') {
          metaIssues.push(localeRel + ' 缺少 meta.' + field)
        }
      }
    }
    if (metaIssues.length > 0) {
      record(manifestRel, false, metaIssues.join('；'))
    } else {
      record(manifestRel, true, '图标与卡片元数据契约齐全')
    }

    // (6) 单开关契约与旧版彻底绝缘契约。
    //     每个技能只有一个开关，严禁出现历史旧版 modelDisabled/userDisabled/LEGACY_FIELDS 引用。
    const switchIssues = []
    if (/['"]modelDisabled['"]/.test(source) || /['"]userDisabled['"]/.test(source) || /LEGACY_FIELDS/.test(source)) {
      switchIssues.push('客户端出现 modelDisabled/userDisabled/LEGACY_FIELDS 废弃引用，必须彻底移除旧版兼容残留')
    }
    if (source.includes('spSwToggles')) {
      switchIssues.push('客户端仍保留双开关布局类名 spSwToggles')
    }
    for (const key of ['invocable', 'invocableHint']) {
      if (!source.includes("t('" + key + "')")) {
        switchIssues.push("单开关界面缺少 t('" + key + "') 取词调用")
      }
      const declaredCount = (source.match(new RegExp(key + ": '", 'g')) || []).length
      if (declaredCount < 2) {
        switchIssues.push('键 ' + key + ' 未在 zh/en 两本字典同时声明（当前 ' + declaredCount + ' 处）')
      }
    }
    if (switchIssues.length > 0) {
      record(sourceRel, false, switchIssues.join('；'))
    } else {
      record(sourceRel, true, '单开关契约齐全')
    }

    // (7) 客户端 require 清单必须落在声明集合内。
    //     宿主按 dsh.client.inject 收窄浏览器模块表；产物里 require 了却没声明
    //     的包，会让整个 client factory 加载失败、配置面板静默消失。这是历史上
    //     真实发生过的缺陷，光靠人工 review 守不住，必须进机器门禁。
    const requireIssues = []
    let pkg = null
    try {
      pkg = JSON.parse(readFileSync(join(this.rootDir, 'package.json'), 'utf8'))
    } catch (err) {
      requireIssues.push('package.json 读取失败: ' + (err?.message ?? String(err)))
    }
    if (pkg !== null) {
      const declared = new Set()
      // 浏览器模块表只解析「已物化」的模块：dsh.client.inject 让工厂先到达，
      // dsh.client.external 指定非基线请求，隐式基线只有宿主 PLATFORM_MODULES。
      // dependencies/peerDependencies 只是 Host/Node 侧安装树的声明，浏览器侧不会
      // 因此物化；把它们算进放行集，等于让「产物 require 了只在 Host 侧存在的包」
      // 通过门禁，后果是 client factory 加载失败、配置面板静默消失（历史上真实复发过三次）。
      // devDependencies 同理，而且它在生产宿主里根本不存在。
      for (const name of (pkg.dsh?.client?.inject ?? [])) declared.add(name)
      for (const spec of (pkg.dsh?.client?.external ?? [])) {
        // external 允许子路径（@scope/name/sub 或 name/sub）；模块表按包名解析，归一到包名。
        declared.add(spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0])
      }
      let requiredSpecs = []
      try {
        requiredSpecs = collectRequireSpecs(source)
      } catch (err) {
        requireIssues.push('require AST 解析失败: ' + (err?.message ?? String(err)))
      }
      for (const spec of requiredSpecs) {
        if (spec === null) {
          requireIssues.push('存在无法静态判定实参的 require(...) 调用（动态 require 实参必须移除或改写为静态模块名）')
          continue
        }
        // react 及其子路径由宿主全局提供，属官方例外。
        if (spec === 'react' || spec.startsWith('react/')) continue
        // 相对路径引用是产物内部结构，与模块表无关。
        if (spec.startsWith('.') || spec.startsWith('node:')) continue
        const pkgName = spec.startsWith('@')
          ? spec.split('/').slice(0, 2).join('/')
          : spec.split('/')[0]
        if (!declared.has(pkgName)) {
          requireIssues.push('产物 require 了未声明的包 ' + spec + '（缺 dsh.client.inject 或 dsh.client.external 会让面板静默消失）')
        }
      }
    }
    if (requireIssues.length > 0) {
      record(clientRel, false, requireIssues.join('；'))
    } else {
      record(clientRel, true, '产物 require 清单均已声明')
    }
    return results
  }
  // 7. 技能正文不得复活自建 HTTP 服务
  // -------------------------------------------------------------------------

  /**
   * 扫描技能正文，报告仍引用已删除的随包服务脚本之处。
   *
   * 可视化协作已改走宿主官方文档预览通道（DSH 的 documentPreviews 内置
   * html/htm，渲染为隔离 iframe）。自建 http 服务带来的是端口、会话密钥、
   * 重连与 WebSocket 四套生命周期，且在客户端 bundle 纯度与安全上都要单独解释。
   *
   * @returns {Promise<Array<{ file: string, marker: string }>>} 违例清单，为空表示通过
   */
  /**
   * 样式注入与回收契约的静态判据（S2-1 门禁本体）。
   *
   * 宿主唯一实现是 dsh-client-ui-renderer 的 src/client/styles/document-styles.ts：
   * 标记为 data-plugin(owner) + data-path(path)，宿主只回收自己 records 内的节点，
   * 不扫描 DOM，也不存在 data-plugin-css 这套 API。
   *
   * 四条判据：
   *   (a) 不得出现宿主不存在的 data-plugin-css；
   *   (b) 必须用 data-plugin + data-path 这一对真实标记；
   *   (c) 样式 ctx.effect 的 disposer 内必须删除自己的节点（.remove()）。
   *       (b)(c) 都限定在该 ctx.effect 的注册区间内，不接受别处的字面量。
   *   (d) var(--dsw-*) 引用的令牌名必须落在已核实的允许清单内，拼错即失败。
   *
   * 关键：检查前先剥掉注释。旧规则按裸 includes 判定，会被注释里的字面量满足，
   * 等于永不失败——这是本条测试专门覆盖的坑。
   *
   * @param {string} source 待检查的源码或产物文本
   * @returns {string[]} 违例清单，为空表示通过
   */
  static styleContractIssues(source) {
    const issues = []
    if (typeof source !== 'string' || source === '') {
      return ['输入不是非空字符串，无法判定样式回收契约']
    }
    let sf
    try {
      sf = parseClientAst(source)
    } catch (err) {
      return ['样式源码无法解析为 JavaScript AST: ' + (err?.message ?? String(err))]
    }
    const seen = new Set()
    const push = (message) => {
      if (!seen.has(message)) {
        seen.add(message)
        issues.push(message)
      }
    }
    /* (a)(d) 只读 AST 中真实的字符串/模板字面量：注释不是 AST 文本，
       字符串里的 // 或 /* 也不会被当成注释剥掉。 */
    const texts = []
    const visitStrings = (node) => {
      if (
        ts.isStringLiteral(node)
        || ts.isNoSubstitutionTemplateLiteral(node)
        || ts.isTemplateHead(node)
        || ts.isTemplateMiddle(node)
        || ts.isTemplateTail(node)
      ) {
        texts.push(node.text)
      }
      ts.forEachChild(node, visitStrings)
    }
    visitStrings(sf)
    for (const text of texts) {
      if (text.includes('data-plugin-css')) {
        push('仍在使用宿主不存在的 data-plugin-css 标记，宿主不会回收该样式节点')
      }
      for (const match of text.matchAll(/var\(\s*(--dsw-[a-z0-9-]+)/g)) {
        const token = match[1]
        if (token.startsWith('--dsw-static-')) continue
        if (!SkillContractChecker.ALLOWED_DSW_TOKENS.has(token)) {
          push('样式引用了宿主不存在的令牌 ' + token + '（核实宿主主题后加入 ALLOWED_DSW_TOKENS）')
        }
      }
    }

    /* (b)(c) 只看真实 ctx.effect(callback) 的语法节点，不再用 600 字符窗口或字符串 includes。 */
    const effects = []
    const visitEffects = (node) => {
      if (
        ts.isCallExpression(node)
        && ts.isPropertyAccessExpression(node.expression)
        && ts.isIdentifier(node.expression.expression)
        && node.expression.expression.text === 'ctx'
        && node.expression.name.text === 'effect'
        && node.arguments.length > 0
        && (ts.isArrowFunction(node.arguments[0]) || ts.isFunctionExpression(node.arguments[0]))
      ) {
        effects.push(node.arguments[0])
      }
      ts.forEachChild(node, visitEffects)
    }
    visitEffects(sf)
    if (effects.length === 0) {
      push('缺少宿主认的标记对 data-plugin(owner) + data-path(path)，宿主无法定位并回收该节点')
      push('样式注入必须位于真实的 ctx.effect(() => { ... }) 回调内，disposer 才能随卸载回收')
      return issues
    }
    let best = null
    for (const effect of effects) {
      const result = analyzeStyleEffect(effect)
      if (result.ok) {
        best = []
        break
      }
      if (best === null || result.issues.length < best.length) best = result.issues
    }
    for (const message of best ?? []) push(message)
    return issues
  }

  async checkNoSelfHostedService() {
    const hits = []
    const walk = async (dir) => {
      const list = await readdir(dir, { withFileTypes: true })
      for (const item of list) {
        if (item.name.startsWith('.')) continue
        const full = join(dir, item.name)
        if (item.isDirectory()) {
          await walk(full)
        } else if (item.name.endsWith('.md')) {
          const content = await readFile(full, 'utf8')
          for (const marker of SkillContractChecker.FORBIDDEN_SERVICE_MARKERS) {
            if (content.includes(marker)) {
              hits.push({
                file: relative(this.rootDir, full).replace(/\\/g, '/'),
                marker,
              })
            }
          }
        }
      }
    }
    await walk(this.skillDir)
    return hits
  }

  // -------------------------------------------------------------------------
  // 6. 随包 shell 脚本的 Shebang 与行尾健壮性自检
  // -------------------------------------------------------------------------

  /**
   * 找出随包 shell 脚本里对同级脚本的裸 exec。
   *
   * 随包脚本在 git 里全部是 100644，npm/marketplace 的解包器也不保证保留 exec 位；
   * POSIX 上 execve 一个 644 的文本脚本返回 EACCES，而 `set -e` 会让命令替换失败
   * 直接中止整个脚本（#2040）。因此 `"$sdd/<name>"` 这类同级调用必须显式交给
   * 解释器：`"${BASH:-bash}" "$sdd/<name>"`。
   *
   * 判定刻意保守：只要出现未带前缀的 `"$sdd/<name>"` 就算违例，哪怕它只是被
   * cat 读取。需要读脚本内容时改用别的变量，不要削弱守卫。
   *
   * @param {string} source 脚本全文
   * @returns {{line: number, call: string}[]} 违例清单，为空表示通过
   */
  static unguardedSiblingExecs(source) {
    const violations = []
    const lines = String(source).split('\n')
    for (let i = 0; i < lines.length; i += 1) {
      const re = /"\$sdd\/[^"]+"/g
      let m
      while ((m = re.exec(lines[i])) !== null) {
        const before = lines[i].slice(0, m.index).trimEnd()
        const guarded = /(?:\$\{BASH:-bash\}|(?:^|[\s=(])bash)"?$/.test(before)
        if (!guarded) violations.push({ line: i + 1, call: m[0] })
      }
    }
    return violations
  }

    checkBundledShellScripts() {
    const shellScripts = [
      'skills/executing-plans/scripts/task-start',
      'skills/executing-plans/scripts/task-done',
      'skills/subagent-driven-development/scripts/task-brief',
      'skills/subagent-driven-development/scripts/review-package',
      'skills/subagent-driven-development/scripts/sdd-workspace',
      'skills/systematic-debugging/find-polluter.sh',
    ]
    const results = []

    for (const scriptRel of shellScripts) {
      const fullPath = join(this.rootDir, scriptRel)
      try {
        const raw = readFileSync(fullPath, 'utf8')
        // 校验 Shebang 头
        if (!raw.startsWith('#!/')) {
          results.push({
            file: scriptRel,
            ok: false,
            error: 'missing valid shebang header (must start with #!/)',
          })
          continue
        }
        // 校验换行符：Shell 脚本在 Unix 环境下若包含 CRLF (\r) 会直接报错
        if (raw.includes('\r')) {
          results.push({
            file: scriptRel,
            ok: false,
            error: 'contains carriage return (CRLF) characters which break shell execution on Unix',
          })
          continue
        }
        // 同级脚本必须经解释器执行（#2040）：直接 exec 100644 的随包脚本在 POSIX 上 EACCES。
        if (/^skills\/[^/]+\/scripts\//.test(scriptRel)) {
          const violations = SkillContractChecker.unguardedSiblingExecs(raw)
          if (violations.length > 0) {
            results.push({
              file: scriptRel,
              ok: false,
              error: 'direct exec of sibling script without ${BASH:-bash} prefix: ' +
                violations.map((v) => `line ${v.line} ${v.call}`).join(', '),
            })
            continue
          }
        }
        results.push({
          file: scriptRel,
          ok: true,
        })
      } catch (err) {
        results.push({
          file: scriptRel,
          ok: false,
          error: err?.message || String(err),
        })
      }
    }

    return results
  }
}
