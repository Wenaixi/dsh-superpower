/**
 * 版本声明与门禁接线的一致性检查（S2-3 / S2-5）。
 *
 * S2-3：engines.dsh 是宿主唯一判定依据，README 与兼容性文档必须与 package.json 同值，
 *       否则用户按文档装包会被宿主静默跳过。
 * S2-5：同名优先级实测脚本必须真的被执行，只断言文件存在等于没接线。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import semver from 'semver'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

/**
 * 提取文档里「支持声明」形态的区间：同时含下界 `>=` 与闭区间上界 `<=` 的比较符链。
 *
 * 为什么不用 text.includes：子串匹配只能证明原文出现过某个片段。
 * `>=0.3.0-0 <=0.3.99 || >=0.5.0` 与放宽下界的 `>=0.3.0 <=0.3.99` 都包含原声明，却表达了
 * 更宽的支持范围。归一化到 semver.validRange 再比较，语义一变就判红。
 *
 * 为什么只取 `>= ... <=` 链：兼容性文档会引用单边片段与开区间反例（例如字面 `>=0.3.0`
 * 在 includePrerelease 下会拒 rc、旧的 `>=0.2.2-rc.1 <0.3.0` 已弃用）来解释为什么不能那样写，
 * 它们不是支持声明。本仓声明的形态固定为闭区间上界（上方用例已钉住），只有同形态的链
 * 才可能是「与 package.json 同值」的声明。
 */
function declaredRangesIn(text) {
  const clause = '(?:>=?|<=?)\\s*[0-9][0-9A-Za-z.\\-]*'
  const chain = new RegExp(clause + '(?:(?:\\s+|\\s*\\|\\|\\s*|\\s*,\\s*)' + clause + ')*', 'g')
  return (text.match(chain) ?? []).filter((item) => />=/.test(item) && /<=/.test(item))
}

test('engines.dsh 在 package.json / README.md / README.zh.md / docs/compatibility.md 四处同值（语义比较）', () => {
  const declared = pkg.engines?.dsh
  assert.equal(typeof declared, 'string')
  const declaredRange = semver.validRange(declared)
  assert.ok(declaredRange, 'engines.dsh 必须是合法的 semver 区间: ' + declared)
  const sites = ['README.md', 'README.zh.md', 'docs/compatibility.md']
  for (const rel of sites) {
    const ranges = declaredRangesIn(readFileSync(join(root, rel), 'utf8'))
    assert.ok(ranges.length > 0, rel + ' 未出现完整的 engines.dsh 区间声明')
    for (const range of ranges) {
      assert.equal(
        semver.validRange(range),
        declaredRange,
        rel + ' 的区间 ' + JSON.stringify(range) + ' 与 package.json 的 engines.dsh 语义不同值: ' + declared,
      )
    }
  }
})

test('engines.dsh 用 0.4.x 闭区间上界与 0.4.0-alpha.1 下界，不再支持 0.3 线', () => {
  const declared = pkg.engines.dsh
  // 必须有闭区间上限（裸版本号与开区间 `<X` 都不合格）
  assert.match(declared, /<=0\.4\.99/, 'engines.dsh 上界必须是 <=0.4.99: ' + declared)
  // 下界必须是 >=0.4.0-alpha.1：字面 >=0.4.0 在宿主 includePrerelease 判定下会拒掉当前发布的 alpha.1，
  // 带预发布后缀才能放行 0.4.0 整条预发布线（alpha/rc/正式版）
  assert.match(declared, />=\s*0\.4\.0-alpha\.1\b/, 'engines.dsh 下界必须是 >=0.4.0-alpha.1: ' + declared)
  // 旧 0.3 线支持已移除，不得再把 0.3 写回声明
  assert.doesNotMatch(
    declared,
    /0\.3\.\d/,
    'engines.dsh 不得再声明旧 0.3 线: ' + declared,
  )
})

test('engines.dsh 精确语义：正向必收，反向必拒', () => {
  // 与宿主同款判定：semver.satisfies(..., { includePrerelease: true })。
  // 正向：0.4.0 整条预发布线（alpha/rc）与正式版到 0.4.99
  for (const v of ['0.4.0-alpha.1', '0.4.0-alpha.2', '0.4.0-rc.1', '0.4.0', '0.4.99']) {
    assert.ok(
      semver.satisfies(v, pkg.engines.dsh, { includePrerelease: true }),
      'engines.dsh 应当接受 ' + v + '（声明: ' + pkg.engines.dsh + '）',
    )
  }
  // 反向：旧 0.3 线全部拒绝，低于 0.4.0-alpha.1 的预发布与超过 0.4.99 的版本也拒绝
  for (const v of ['0.3.0-alpha.1', '0.3.0-rc.4', '0.3.0-rc.5', '0.3.0', '0.3.99', '0.4.0-0', '0.5.0-alpha.1', '0.5.0']) {
    assert.ok(
      !semver.satisfies(v, pkg.engines.dsh, { includePrerelease: true }),
      'engines.dsh 不应接受 ' + v + '（声明: ' + pkg.engines.dsh + '）',
    )
  }
})

test('区间同值必须按语义比较：复合区间与放宽下界都不等于声明', () => {
  /* 旧实现只取第一个 >= 与第一个 <=/<，其余子句被丢掉：
     '>=0.4.0-alpha.1 <=0.4.99 || >=0.2.0' 会按主区间判定而全绿。
     semver.validRange 保留完整语义，这两个写法都必须判为不等。 */
  const declared = semver.validRange(pkg.engines.dsh)
  assert.ok(declared)
  assert.notEqual(semver.validRange(pkg.engines.dsh + ' || >=0.2.0'), declared, '|| 分支必须判为不同值')
  assert.notEqual(semver.validRange('>=0.4.0 <=0.4.99'), declared, '放宽下界必须判为不同值')
  assert.notEqual(semver.validRange('>=0.3.0-0 <=0.3.99'), declared, '旧 0.3 区间必须判为不同值')
})

test('verify 链路必须真的执行同名优先级实测脚本', () => {
  assert.match(
    String(pkg.scripts?.verify ?? ''),
    /check-same-name-priority\.mjs/,
    'package.json 的 verify 未执行 scripts/check-same-name-priority.mjs',
  )
})

test('dsh-tools.md 以 0.4.0-alpha.1 为核对基准，且不残留已退役的工具名', () => {
  const text = readFileSync(
    join(root, 'skills/using-superpowers/references/dsh-tools.md'),
    'utf8',
  )
  assert.match(text, /0\.4\.0-alpha\.1/, '页首必须记录核对版本 0.4.0-alpha.1')
  // 0.4.0 线仍然存在的工具名
  for (const name of [
    'schedule_create', 'schedule_edit', 'schedule_list', 'schedule_view',
    'enter_worktree', 'exit_worktree', 'cordis_inspect',
    'team_task_create', 'wait_agent',
  ]) {
    assert.ok(text.includes(name), 'dsh-tools.md 缺少当前存在的工具名 ' + name)
  }
  // 已退役或从未在 0.3.0 线注册的旧名
  for (const name of [
    'schedule_delete', 'schedule_update', 'cordis_inspect_list', 'cordis_inspect_query',
    'spawn_teammate', '@deepseek-ai/dsh-experimental-tool-agent-team', 'packages/workflow/tool-ralph',
  ]) {
    assert.ok(!text.includes(name), 'dsh-tools.md 不应再出现旧名 ' + name)
  }
})

test('CHANGELOG 的 [8.1.9] 已发布段落不保留与 [Unreleased] 互斥的待办状态', () => {
  const text = readFileSync(join(root, 'CHANGELOG.md'), 'utf8')
  const start = text.indexOf('## [8.1.9]')
  assert.ok(start >= 0, 'CHANGELOG 缺少 [8.1.9] 段')
  const end = text.indexOf('## [8.1.8]', start)
  assert.ok(end > start, 'CHANGELOG 缺少 [8.1.8] 段作为 [8.1.9] 的边界')
  // 已发布段落只记既成事实。曾出现「待装上 pnpm 后单独刷到 0.3.0-rc.2 并更新锁文件」，
  // 与 [Unreleased] 中「已对齐 0.3.0-rc.4」互斥；同类未完成陈述出现即回归。
  assert.doesNotMatch(
    text.slice(start, end),
    /待装上 pnpm|待刷到/,
    '[8.1.9] 段出现未完成的待办式陈述',
  )
  // 验收口径覆盖全文件：[Unreleased] 也不得再引用旧句。
  assert.doesNotMatch(text, /待装上 pnpm|待刷到/, 'CHANGELOG 仍残留待办式措辞')
})

test('README 双语对包名事实表述一致：双包名同源同版本，只装其一', () => {
  const en = readFileSync(join(root, 'README.md'), 'utf8')
  const zh = readFileSync(join(root, 'README.zh.md'), 'utf8')
  assert.match(en, /same source at the same version/, 'README.md 丢失同源同版本表述')
  assert.match(zh, /同源同版本/, 'README.zh.md 未同步同源同版本表述')
  assert.match(zh, /不要同时安装/, 'README.zh.md 未说明两包共享 id 不可同时安装')
  // 旧包名只允许留在 CHANGELOG 的历史语境里
  assert.doesNotMatch(zh, /6\.3\.0-dsh\.6/, 'README.zh.md 仍把无 scope 包描述为停留在旧版本')
})

test('兼容性文档不把具体版本写成「当前已发布」，且 >=0.4.0 拒 alpha.1 的论据实测成立', () => {
  const text = readFileSync(join(root, 'docs/compatibility.md'), 'utf8')
  assert.doesNotMatch(
    text,
    /当前已发布的?\s*`?0\.\d+\.\d+/,
    'docs/compatibility.md 仍在用「当前已发布」描述某个具体版本',
  )
  // 该段论据的核心：字面 >=0.4.0 在 includePrerelease 判定下也拒掉 0.4.0 的预发布版本
  for (const v of ['0.4.0-alpha.1', '0.4.0-alpha.2', '0.4.0-rc.1']) {
    assert.ok(!semver.satisfies(v, '>=0.4.0', { includePrerelease: true }), '>=0.4.0 应当拒掉 ' + v)
  }
  assert.ok(semver.satisfies('0.4.0', '>=0.4.0', { includePrerelease: true }), '>=0.4.0 应当接受正式版 0.4.0')
})

test('README 双语安装命令逐条对应：A / A2 / B 两版齐全', () => {
  const en = readFileSync(join(root, 'README.md'), 'utf8')
  const zh = readFileSync(join(root, 'README.zh.md'), 'utf8')
  const commands = [
    'add @wenaixi/dsh-superpower',
    'add dsh-superpower',
    'add github:Wenaixi/dsh-superpower',
  ]
  for (const command of commands) {
    for (const [name, text] of [['README.md', en], ['README.zh.md', zh]]) {
      assert.ok(text.includes(command), name + ' 缺少安装命令 ' + command)
    }
  }
})

/* ---------------------------------------------------------------------------
 * 第 27 轮（发现 #36-#44）：文档与注释必须与宿主/运行时事实一致。
 * 每条断言都能对旧文本失败，改回旧说法即变红。
 * ------------------------------------------------------------------------- */

test('using-superpowers 不再称 workflow 不在默认装配内（#36）', () => {
  const text = readFileSync(join(root, 'skills/using-superpowers/SKILL.md'), 'utf8')
  const line = text.split(/\r?\n/).find((entry) => entry.includes('`workflow` tool')) ?? ''
  assert.ok(line, '缺少 workflow 工具说明行')
  assert.doesNotMatch(line, /not part of the default assembly/, 'standard 预设默认挂载 workflow，不得再说它不在默认装配内')
  assert.match(line, /standard/, '必须点名 standard 预设可用')
  assert.match(line, /subagent/, '不可用时应给出 subagent 扇出替代')
})

test('rank 只在同层内宣称最高优先级，并说明跨层由最近层胜出（#37）', () => {
  const source = readFileSync(join(root, 'src/superpowers.ts'), 'utf8')
  const context = readFileSync(join(root, 'CONTEXT.md'), 'utf8')
  assert.doesNotMatch(source, /rank 10 使本插件技能优先级最高/, '源码头注释仍宣称无条件最高')
  assert.doesNotMatch(source, /本插件技能优先级最高/, 'rank 注释仍宣称无条件最高')
  assert.doesNotMatch(context, /保证本插件技能在同名裁决中胜出/, 'CONTEXT.md 仍是旧说法')
  for (const [name, text] of [['src/superpowers.ts', source], ['CONTEXT.md', context]]) {
    assert.match(text, /同层/, name + ' 未限定 rank 只在同层内生效')
    assert.match(text, /跨层/, name + ' 未说明跨层裁决')
    assert.match(text, /最近层/, name + ' 未说明最近层胜出')
  }
})

test('README 双语验证锚点与包名无关，更新/卸载用占位符（#38）', () => {
  for (const rel of ['README.md', 'README.zh.md']) {
    const text = readFileSync(join(root, rel), 'utf8')
    assert.ok(text.includes('grep -A2 superpowers'), rel + ' 验证命令应以 superpowers 为锚点')
    assert.ok(!text.includes('grep -A2 "@wenaixi/dsh-superpower"'), rel + ' 验证命令仍只认 scoped 包名')
    assert.ok(text.includes('add <package>') && text.includes('remove <package>'), rel + ' 更新/卸载应使用 <package> 占位符')
  }
})

test('Config 描述不含包名，构建产物也不残留 scoped 名（#41）', () => {
  const source = readFileSync(join(root, 'src/superpowers.ts'), 'utf8')
  assert.doesNotMatch(source, /\.description\('@wenaixi\/dsh-superpower 插件配置'\)/, 'Config 描述仍硬编码 scoped 包名')
  const artifact = readFileSync(join(root, 'lib/superpowers.js'), 'utf8')
  assert.doesNotMatch(artifact, /\.description\('@wenaixi\/dsh-superpower 插件配置'\)/, 'lib 产物仍残留 scoped 名（改完 src 必须重建 lib）')
})

test('未配置语言时的文案准确描述「跟随宿主、英文兜底」（#42）', () => {
  const client = readFileSync(join(root, 'src/client.js'), 'utf8')
  assert.match(client, /未设置：跟随宿主界面语言；宿主未设置语言时默认使用英文/, '中文 langUnsetHint 未说明跟随宿主并以英文兜底')
  assert.match(client, /Not set: follows the Host UI language; English is the fallback/, '英文 langUnsetHint 未说明跟随宿主并以英文兜底')
  assert.doesNotMatch(client, /未设置：默认使用英文/, '中文提示仍把默认英文说成无条件结论')
  const en = readFileSync(join(root, 'README.md'), 'utf8')
  const zh = readFileSync(join(root, 'README.zh.md'), 'utf8')
  assert.match(en, /When unset, descriptions follow the Host UI language/, 'README.md 未说明未配置时跟随宿主')
  assert.match(zh, /未设置时描述跟随宿主界面语言/, 'README.zh.md 未说明未配置时跟随宿主')
})

test('diagnosing-superpowers 不再把 ~/.superpowers 称为 DSH 数据区（#43）', () => {
  const skill = readFileSync(join(root, 'skills/diagnosing-superpowers/SKILL.md'), 'utf8')
  assert.doesNotMatch(skill, /DSH data area/, '仍把 ~/.superpowers 称为 DSH 数据区')
  assert.match(skill, /independent of\s+`DSH_HOME`/, '必须说明工作区独立于 DSH_HOME')
  for (const rel of ['skills/diagnosing-superpowers/templates/case.md', 'skills/diagnosing-superpowers/templates/report.md']) {
    const text = readFileSync(join(root, rel), 'utf8')
    assert.match(text, /independent of DSH_HOME/, rel + ' 模板未标注独立于 DSH_HOME')
  }
})

test('卡片文档同时给出可见标题与包名（#44）', () => {
  const en = readFileSync(join(root, 'README.md'), 'utf8')
  const zh = readFileSync(join(root, 'README.zh.md'), 'utf8')
  const skill = readFileSync(join(root, 'skills/using-superpowers/SKILL.md'), 'utf8')
  assert.match(en, /Superpowers Skill Suite[^\n]*@wenaixi\/dsh-superpower/, 'README.md 未同时给出卡片标题与包名')
  assert.match(zh, /Superpowers 技能套件[^\n]*@wenaixi\/dsh-superpower/, 'README.zh.md 未同时给出卡片标题与包名')
  assert.match(skill, /Superpowers Skill Suite[^\n]*@wenaixi\/dsh-superpower/, 'using-superpowers 未同时给出卡片标题与包名')
})

test('CONTRIBUTING 隔离验收代码块必须先导出一次性 DSH_HOME 且不得使用替换式 --from-default-profile', () => {
  const text = readFileSync(join(root, 'CONTRIBUTING.md'), 'utf8')
  const start = text.indexOf('### 静态门禁测不到的部分：隔离实例验收')
  const end = text.indexOf('### 发布流程', start)
  assert.ok(start >= 0 && end > start, 'CONTRIBUTING 缺少隔离实例验收段')
  const section = text.slice(start, end)
  const blocks = [...section.matchAll(/```bash\r?\n([\s\S]*?)```/g)].map((m) => m[1])
  assert.ok(blocks.length >= 1, '隔离实例验收段缺少 bash 示例块')
  const block = blocks[0]
  const exportAt = block.indexOf('export DSH_HOME=')
  assert.ok(exportAt >= 0, '隔离验收必须先 export DSH_HOME，否则默认指向真实 ~/.dsh')
  const firstDsh = block.search(/^dsh\b/m)
  assert.ok(firstDsh > exportAt, 'DSH_HOME 必须在第一个 dsh 命令之前导出')
  assert.ok(
    block.includes('dsh plugin --profile verify add @deepseek-ai/dsh-web-app'),
    '必须先用 plugin add 新建独立 profile 并安装 dsh-web-app',
  )
  assert.ok(block.includes('file:'), '必须安装本地 tarball 到独立 profile')
  assert.ok(!block.includes('--from-default-profile'), '禁止会替换目标 profile 的 --from-default-profile')
  assert.ok(!block.includes('<新实例名>'), '不得残留 <新实例名> 占位命令')
  assert.ok(section.includes('替换') && section.includes('禁止'), '说明段必须解释替换风险并明确禁止对真实 ~/.dsh 使用')
})

test('浏览器手动验收依赖已声明且仍标注可选、非自动门禁（C-F09）', () => {
  const reqPath = join(root, 'scripts/browser/requirements.txt')
  assert.ok(existsSync(reqPath), '缺少 scripts/browser/requirements.txt')
  const req = readFileSync(reqPath, 'utf8')
  assert.match(req, /playwright==\d+\.\d+\.\d+/, 'requirements 必须固定声明 playwright 版本')
  assert.match(req, /PyYAML==\d+\.\d+\.\d+/, 'requirements 必须声明 PyYAML（结构化 YAML 断言依赖）')
  for (const [name, text, optionalWord] of [
    ['README.md', readFileSync(join(root, 'README.md'), 'utf8'), 'Optional'],
    ['README.zh.md', readFileSync(join(root, 'README.zh.md'), 'utf8'), '可选'],
  ]) {
    assert.ok(text.includes('requirements.txt'), name + ' 必须给出 requirements.txt 安装命令')
    assert.ok(text.includes('playwright install chromium'), name + ' 必须说明安装 Chromium')
    assert.ok(text.includes(optionalWord), name + ' 必须醒目标注可选/手动')
    assert.ok(text.includes('DSH_VERIFY_ISOLATED=1'), name + ' 示例必须包含显式隔离 opt-in')
    assert.ok(text.includes('not part of') || text.includes('不在') || text.includes('不属于'), name + ' 必须说明不在自动门禁内')
  }
  const verify = String(pkg.scripts?.verify ?? '')
  assert.doesNotMatch(verify, /verify-switch-ui\.py|verify-model-perception\.py/, '浏览器脚本不得进入 npm verify 自动链')
  for (const rel of ['.github/workflows/ci.yml', '.github/workflows/release.yml']) {
    const workflow = readFileSync(join(root, rel), 'utf8')
    assert.doesNotMatch(workflow, /verify-switch-ui\.py|verify-model-perception\.py/, rel + ' 不得调用手动浏览器脚本')
  }
})

test('模型探针文档诚实降级：README 双语说明仅 disabled YAML 重放与不覆盖范围（B-F03）', () => {
  const en = readFileSync(join(root, 'README.md'), 'utf8')
  const zh = readFileSync(join(root, 'README.zh.md'), 'utf8')
  assert.doesNotMatch(en, /same state|single source of truth/i, 'README.md 不得把 YAML 重放夸大为同一状态必然一致')
  assert.doesNotMatch(zh, /必然.*同一|不存在两套真相/, 'README.zh.md 不得夸大为必然同一状态')
  for (const [name, text, phrases] of [
    ['README.md', en, ['ConfigForm', 'Loader', 'inherited', 'language switching']],
    ['README.zh.md', zh, ['ConfigForm', 'Loader', '继承层', '语言切换']],
  ]) {
    for (const phrase of phrases) {
      assert.ok(text.includes(phrase), name + ' 必须诚实说明边界: ' + phrase)
    }
  }
  const modelPy = readFileSync(join(root, 'scripts/browser/verify-model-perception.py'), 'utf8')
  assert.match(modelPy, /VERIFY_EXPECTED_PLUGIN_ROOT/, '探针必须支持校验解析到的包来源')
})

test('github-issues 的 template 参数指向仓库真实模板且字段同源（C-F10）', () => {
  const issueRef = readFileSync(join(root, 'skills/diagnosing-superpowers/references/github-issues.md'), 'utf8')
  const matched = /template=([A-Za-z0-9_.-]+)/.exec(issueRef)
  assert.ok(matched, 'github-issues 缺少 template 参数')
  assert.equal(matched[1], 'diagnosis_report.md')
  const tplPath = join(root, '.github', 'ISSUE_TEMPLATE', matched[1])
  assert.ok(existsSync(tplPath), '仓库缺少 github-issues 链接指向的 issue 模板: ' + matched[1])
  const tpl = readFileSync(tplPath, 'utf8')
  assert.match(tpl, /^---\r?\n/, 'issue 模板必须带 frontmatter')
  for (const phrase of ['name:', 'about:', 'labels:', 'assignees:']) {
    assert.ok(tpl.includes(phrase), 'issue 模板 frontmatter 缺少 ' + phrase)
  }
  for (const heading of ['Environment', 'What happened', 'Steps to reproduce', 'Expected behavior', 'Actual behavior', 'Debug log']) {
    assert.ok(tpl.includes(heading), 'issue 模板缺少关键标题: ' + heading)
  }
  const skillTpl = readFileSync(join(root, 'skills/diagnosing-superpowers/templates/issue.md'), 'utf8')
  for (const field of ['Superpowers version', 'Harness', 'Harness version', 'Your model', 'All plugins', 'OS']) {
    assert.ok(skillTpl.includes(field), '技能内模板缺少字段: ' + field)
    assert.ok(tpl.includes(field), '仓库 issue 模板缺少同源字段: ' + field)
  }
  assert.match(tpl, /scrubbed|redaction/i, '模板必须说明脱敏/附件口径')
})

test('同名优先级必选与可选脚本口径一致（C-F11）', () => {
  const verify = String(pkg.scripts?.verify ?? '')
  assert.match(verify, /check-same-name-priority\.mjs/, 'verify 必须执行自研桩')
  assert.doesNotMatch(verify, /check-same-name-priority-fs\.mjs/, 'verify 不得要求官方 fs 脚本')
  const text = readFileSync(join(root, 'CONTRIBUTING.md'), 'utf8')
  const start = text.indexOf('### 本地质量门禁')
  const end = text.indexOf('### 静态门禁测不到的部分', start)
  assert.ok(start >= 0 && end > start, 'CONTRIBUTING 缺少本地质量门禁段')
  const section = text.slice(start, end)
  const blocks = [...section.matchAll(/```bash\r?\n([\s\S]*?)```/g)].map((m) => m[1])
  assert.ok(blocks.length >= 1, '缺少必跑代码块')
  assert.match(blocks[0], /pnpm verify/, '必跑块必须走统一 verify 入口（它已包含自研桩）')
  assert.doesNotMatch(blocks[0], /^node --test/m, '必跑块不得绕过统一 runner 直接跑 node --test')
  assert.doesNotMatch(blocks[0], /^node scripts\/[a-z0-9-]+\.test\.mjs/m, '必跑块不得绕过 runner 直接点名测试文件')
  assert.doesNotMatch(blocks[0], /check-same-name-priority-fs\.mjs/, '官方 fs 脚本不得留在提交前必过块')
  assert.match(section, /check-same-name-priority-fs\.mjs[\s\S]{0,200}(可选|纯 CI 不要求)/, '可选说明段必须点名 fs 脚本与可选口径')
  assert.doesNotMatch(section, /两个同名裁决脚本.*都.*才算|两个同名裁决脚本与开关脚本都报/, '不得再写旧必选口径')
})

test('using-superpowers 只描述单一总开关，不保留分侧 when off（C-F12）', () => {
  const text = readFileSync(join(root, 'skills/using-superpowers/SKILL.md'), 'utf8')
  assert.doesNotMatch(text, /Model invocable:\s*when off/i, '不得保留模型侧独立 when off 说明')
  assert.doesNotMatch(text, /User invocable:\s*when off/i, '不得保留用户侧独立 when off 说明')
  assert.doesNotMatch(text, /Toggles take effect/, '不得使用复数 Toggles')
  assert.match(text, /one switch/i, '必须说明每个技能只有一个总开关')
  assert.match(text, /same switch|both sides/i, '必须说明同一开关同时作用于两侧')
  assert.match(text, /slash-command/i, '必须说明关闭影响斜杠命令补全')
  assert.match(text, /CLI/i, '必须说明关闭影响 CLI 技能列表')
})

test('随包技能文档不含失效技能目录路径与本机盘符路径（C-F13）', () => {
  const walk = (dir, out = []) => {
    for (const item of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, item.name)
      if (item.isDirectory()) walk(full, out)
      else if (item.name.endsWith('.md')) out.push(full)
    }
    return out
  }
  const skipped = new Set(['skills/writing-skills/SKILL.md'])
  const hits = []
  for (const full of walk(join(root, 'skills'))) {
    const rel = relative(root, full).replace(/\\/g, '/')
    if (skipped.has(rel)) continue
    const lines = readFileSync(full, 'utf8').split(/\r?\n/)
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]
      if (
        /skills\/(?:debugging|testing|skill-creation)\b/.test(line)
        || /(?<![A-Za-z0-9])skill-creation\/SKILL\.md/.test(line)
        || /(?<![A-Za-z0-9])[A-Za-z]:[\\/](?!\/)/.test(line)
      ) {
        hits.push(rel + ':' + (i + 1) + ': ' + line.trim().slice(0, 100))
      }
    }
  }
  assert.deepEqual(hits, [], '随包技能文档仍含失效目录路径或本机盘符路径:\n' + hits.join('\n'))
})

test('verify 链路执行会话目录更新探针且官方依赖已声明（C-F02）', () => {
  assert.match(
    String(pkg.scripts?.verify ?? ''),
    /node scripts\/verify-session-catalog-update\.mjs/,
    'verify 链必须执行 verify-session-catalog-update.mjs',
  )
  assert.equal(pkg.devDependencies?.['@deepseek-ai/dsh-tool-skill'], '0.4.0-alpha.1')
  const src = readFileSync(join(root, 'scripts/verify-session-catalog-update.mjs'), 'utf8')
  assert.ok(!src.includes('process.exit(0)'), '探针不得再以 exit 0 软跳过')
  assert.ok(src.includes('process.exit(1)'), '缺模块/加载失败/fiber 未激活必须 exit(1)')
  assert.ok(!src.includes('跳过：未找到'), '不得保留缺件跳过文案')
  assert.ok(src.includes("await import('@deepseek-ai/dsh-tool-skill')"), '必须直接导入声明的官方依赖')
})

test('真实 Loader volatile 场景已声明官方依赖并诚实标注 handler 级覆盖（C-F08）', () => {
  assert.equal(pkg.devDependencies?.['@deepseek-ai/cordis-plugin-loader'], '1.2.2-alpha.4')
  const src = readFileSync(join(root, 'scripts/check-skill-switches.mjs'), 'utf8')
  assert.ok(src.includes('@deepseek-ai/cordis-plugin-loader'), 'check-skill-switches 必须尝试加载官方 Loader')
  assert.ok(src.includes('ctx.loader.create') || src.includes('loader.create'), '必须调用真实 Loader create')
  assert.ok(src.includes('ctx.loader.update') || src.includes('loader.update'), '必须调用真实 Loader update')
  assert.match(src, /handler 级|handler\/缓存/, '必须说明场景 1-8 为 handler/缓存级覆盖')
  assert.match(src, /app-boot\/config-reload/, '必须如实说明真实 settings/config-reload 派发未在自动链覆盖')
})

test('SDD 与 inline 执行技能声明 bash 前置条件，README 说明 Windows 需要 POSIX shell（#29）', () => {
  const en = readFileSync(join(root, 'README.md'), 'utf8')
  const zh = readFileSync(join(root, 'README.zh.md'), 'utf8')
  for (const [name, text] of [['README.md', en], ['README.zh.md', zh]]) {
    assert.match(text, /Git Bash/, name + ' 未说明 Windows 需要 Git Bash / POSIX shell')
    assert.match(text, /subagent-driven-development[\s\S]{0,400}executing-plans|executing-plans[\s\S]{0,400}subagent-driven-development/, name + ' 未点名受影响的两个技能')
  }
  for (const rel of ['skills/subagent-driven-development/SKILL.md', 'skills/executing-plans/SKILL.md']) {
    const text = readFileSync(join(root, rel), 'utf8')
    assert.match(text, /Shell precondition/, rel + ' 未声明 shell 前置条件')
    assert.match(text, /bash --version/, rel + ' 未给出 bash 可用性检查命令')
    assert.match(text, /pwsh/, rel + ' 未说明 pwsh-only 宿主上的失败提示')
    assert.match(text, /stop/i, rel + ' 未要求检查失败时停下')
  }
})

test('README 双语浏览器验收可照抄：PROFILE_DIR 先定义，expected.json 生成与消费同路径（#32）', () => {
  for (const rel of ['README.md', 'README.zh.md']) {
    const text = readFileSync(join(root, rel), 'utf8')
    const profileDef = text.indexOf('PROFILE_DIR="$DSH_HOME/profiles/<profile>"')
    const firstUse = text.indexOf('$PROFILE_DIR/cordis.patch.yml')
    assert.ok(profileDef >= 0, rel + ' 未定义 PROFILE_DIR')
    assert.ok(firstUse > profileDef, rel + ' PROFILE_DIR 必须在首次使用前定义')
    const gen = /writeFileSync\('([^']*expected\.json)'/.exec(text)
    assert.ok(gen, rel + ' 缺少 expected.json 生成命令')
    assert.equal(gen[1], '.verify-shots/expected.json', rel + ' expected.json 生成路径与脚本消费路径不一致')
    assert.match(text, /mkdir -p \.verify-shots/, rel + ' 生成 expected.json 前必须先创建目录')
    assert.match(text, /\.verify-shots\/expected\.json/, rel + ' verify-switch-ui 参数必须读取 .verify-shots/expected.json')
  }
})

test('英文 README 的语言选择器文案与英文界面一致（#33）', () => {
  const en = readFileSync(join(root, 'README.md'), 'utf8')
  const client = readFileSync(join(root, 'src/client.js'), 'utf8')
  assert.match(client, /langAuto: 'Follow host \(auto\)'/, '英文词典的自动项文案变了，README 需要同步')
  assert.match(en, /Follow host \(auto\)/, 'README.md 未给出英文界面的自动项文案')
  assert.doesNotMatch(en, /`中文 \/ English \/ 跟随宿主（自动）`/, 'README.md 仍把中文专属文案当作英文界面的控件文案')
})
