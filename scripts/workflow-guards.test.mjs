/**
 * CI / Release 工作流的守卫接线测试。
 *
 * 三条纪律只有在工作流里按正确顺序真正执行才有意义，步骤被删掉或顺序被挪动时
 * 这里必须变红：
 * 1) 已提交的 lib/ 与 src/ 的对账必须发生在任何会重建 lib 的测试之前，
 *    否则测试内的构建会把漂移掩盖掉；且门禁必须能看见未跟踪的新产物，
 *    否则新增模块漏提交 lib 时 CI 与发布都放行；
 * 2) 变体 tarball 自检必须在主包发布之前，否则失败时主包已发出，形成半发布；
 * 3) -dsh.N 版本必须用 dsh 标签发布，且两个包名都要补齐 dist-tag，不能抢占 latest。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse } from 'yaml'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => readFileSync(join(root, rel), 'utf8')

const DRIFT_CHECK = 'git add --intent-to-add lib && git diff --exit-code --ignore-cr-at-eol -- lib'
const NPM_TAG_EXPR = '--tag "${{ steps.npm_tag.outputs.tag }}"'

/** 取出工作流第一个 job 的步骤列表，统一补上空的 run/name/env/id 方便断言。 */
function stepsOf(rel) {
  const doc = parse(read(rel))
  const job = Object.values(doc.jobs)[0]
  return job.steps.map((step) => ({
    id: step.id ?? '',
    name: step.name ?? '',
    run: step.run ?? '',
    env: step.env ?? {},
  }))
}

/** 定位第一个包含指定文本的步骤，找不到直接断言失败。 */
function indexOfRun(steps, needle) {
  const index = steps.findIndex((step) => step.run.includes(needle))
  assert.notEqual(index, -1, `工作流缺少包含「${needle}」的步骤`)
  return index
}

test('ci.yml 在重建 lib 的测试之前对账已提交的 lib/', () => {
  const steps = stepsOf('.github/workflows/ci.yml')
  const build = indexOfRun(steps, 'pnpm build')
  const drift = indexOfRun(steps, DRIFT_CHECK)
  const verify = indexOfRun(steps, 'pnpm verify')
  assert.ok(build < drift, 'lib 对账必须在 pnpm build 之后')
  assert.ok(drift < verify, 'lib 对账必须在 pnpm verify 之前，否则测试内的重建会掩盖漂移')
})

test('release.yml 同样在 verify 之前对账 lib/', () => {
  const steps = stepsOf('.github/workflows/release.yml')
  const build = indexOfRun(steps, 'pnpm build')
  const drift = indexOfRun(steps, DRIFT_CHECK)
  const verify = indexOfRun(steps, 'pnpm verify')
  assert.ok(build < drift, 'lib 对账必须在 pnpm build 之后')
  assert.ok(drift < verify, 'lib 对账必须在 pnpm verify 之前，否则测试内的重建会掩盖漂移')
})

test('lib 漂移门禁能看见未跟踪的新产物（行为验证）', () => {
  const steps = stepsOf('.github/workflows/ci.yml')
  const driftStep = steps.find((step) => step.run.includes(DRIFT_CHECK))
  assert.ok(driftStep, 'ci.yml 缺少 lib 漂移门禁步骤')

  /* 在一次性 git 仓库里原样执行工作流里的命令：
     未跟踪的新 lib 产物必须让门禁变红，真正入库后才允许变绿。 */
  const dir = mkdtempSync(join(tmpdir(), 'superpower-drift-'))
  try {
    const git = (...args) =>
      execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
    git('init', '-q')
    git('config', 'user.email', 'ci@example.invalid')
    git('config', 'user.name', 'ci')
    mkdirSync(join(dir, 'lib'))
    writeFileSync(join(dir, 'lib', 'a.js'), 'export const a = 1\n')
    git('add', 'lib')
    git('commit', '-qm', 'base')

    writeFileSync(join(dir, 'lib', 'b.js'), 'export const b = 2\n')
    const untracked = spawnSync(driftStep.run, { cwd: dir, shell: true, encoding: 'utf8' })
    assert.equal(untracked.error, undefined, `门禁命令无法启动：${untracked.error}`)
    assert.notEqual(untracked.status, 0, '未跟踪的新 lib 产物必须让门禁变红')

    git('add', 'lib')
    const tracked = spawnSync(driftStep.run, { cwd: dir, shell: true, encoding: 'utf8' })
    assert.equal(tracked.error, undefined, `门禁命令无法启动：${tracked.error}`)
    assert.equal(tracked.status, 0, `产物入库后门禁必须变绿：${tracked.stdout}${tracked.stderr}`)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('release.yml 在主包发布之前自检真实变体 tarball', () => {
  const steps = stepsOf('.github/workflows/release.yml')
  const variantCheck = indexOfRun(steps, 'node scripts/check-variant-tarball.mjs')
  const mainPublish = indexOfRun(steps, 'npm publish --access public')
  assert.ok(
    variantCheck < mainPublish,
    '变体自检必须在主包发布之前，否则变体失败时主包已经发出去了',
  )
})

test('release.yml 的主包与变体发布都带 --tag，标签由 npm-tag 计算', () => {
  const steps = stepsOf('.github/workflows/release.yml')
  const publishSteps = steps.filter((step) => /npm publish/.test(step.run))
  assert.ok(publishSteps.length >= 2, '应当同时发布主包与无 scope 变体')
  for (const step of publishSteps) {
    assert.ok(step.run.includes(NPM_TAG_EXPR), `发布步骤缺少 ${NPM_TAG_EXPR}：${step.run}`)
  }
})

test('release.yml 的 dsh dist-tag 步骤覆盖两个包名', () => {
  const steps = stepsOf('.github/workflows/release.yml')
  const distTagStep = steps.find((step) => step.run.includes('npm dist-tag add'))
  assert.ok(distTagStep, '工作流缺少 npm dist-tag add 步骤')
  /* 按空白拆词元后逐个比对完整包名，不用子串正则：`@wenaixi/dsh-superpower`
     本身就含 `dsh-superpower`，子串判定会让缺掉无 scope 包名的工作流仍然全绿。 */
  const tokens = distTagStep.run
    .split(/\s+/)
    .map((token) => token.replace(/^["'`]+/, '').replace(/["'`;]+$/, ''))
    .filter(Boolean)
  const refsTo = (name) => tokens.filter((token) => token === name || token.startsWith(name + '@'))
  for (const name of ['@wenaixi/dsh-superpower', 'dsh-superpower']) {
    assert.equal(
      refsTo(name).length,
      1,
      `dist-tag 必须恰好覆盖 ${name} 一次（历史上无 scope 包停在 6.3.0-dsh.6）`,
    )
  }
})

test('release.yml 的发布令牌只注入需要认证的 npm 步骤', () => {
  const steps = stepsOf('.github/workflows/release.yml')
  const auth = steps.find((step) => step.id === 'npm_auth')
  assert.ok(auth, '认证步骤必须有 id: npm_auth，后续步骤才能引用它的输出')
  assert.ok(
    !auth.run.includes('GITHUB_ENV'),
    '令牌不得写进 GITHUB_ENV：整个 job（含 pnpm install 的依赖生命周期脚本）都会继承',
  )
  assert.ok(!auth.run.includes('.npmrc'), '令牌不得写进 ~/.npmrc')
  assert.ok(auth.run.includes('GITHUB_OUTPUT'), '令牌应写进步骤输出 GITHUB_OUTPUT')

  const install = indexOfRun(steps, 'pnpm install')
  const tokenRef = '${{ steps.npm_auth.outputs.token }}'
  for (const step of steps.slice(0, install + 1)) {
    assert.ok(
      !('NODE_AUTH_TOKEN' in step.env),
      `安装依赖之前或之中不得注入 NODE_AUTH_TOKEN：${step.name || step.run}`,
    )
  }

  const needsAuth = [
    'npm whoami',
    'npm publish --access public',
    'npm publish "$TGZ"',
    'npm deprecate',
    'npm dist-tag add',
  ]
  for (const needle of needsAuth) {
    const step = steps.find((entry) => entry.run.includes(needle))
    assert.ok(step, `工作流缺少步骤：${needle}`)
    assert.equal(
      step.env.NODE_AUTH_TOKEN,
      tokenRef,
      `${needle} 步骤未按步骤注入 NODE_AUTH_TOKEN`,
    )
  }
})

test('release.yml 的令牌格式告警对「格式错但够长」也触发', () => {
  const line = read('.github/workflows/release.yml')
    .split('\n')
    .find((entry) => entry.includes('.test(clean)'))
  assert.ok(line, '未找到令牌格式校验表达式')
  const expression = line.slice(line.indexOf('(') + 1, line.lastIndexOf(')'))
  const shouldWarn = new Function('clean', `return (${expression})`)
  assert.equal(shouldWarn('not-a-token-but-long-enough-123'), true, '格式完全错误的长令牌必须告警')
  assert.equal(shouldWarn('npm_abc'), true, '过短的令牌必须告警')
  assert.equal(shouldWarn('npm_' + 'a'.repeat(30)), false, '合法令牌不应告警')
})

test('ci.yml 显式收窄 GITHUB_TOKEN 权限，release.yml 保留写权限', () => {
  const ci = parse(read('.github/workflows/ci.yml'))
  assert.deepEqual(ci.permissions, { contents: 'read' }, 'ci.yml 必须是只读权限')
  const release = parse(read('.github/workflows/release.yml'))
  assert.equal(release.permissions?.contents, 'write', 'release.yml 创建 Release 需要写权限')
})

test('工作流里所有 uses 必须钉在 40 位 commit SHA 或本地路径上', () => {
  /* action 的版本 tag 是可变的：上游可以随时把 v4 指到新 commit。release.yml
     的 job 持有 NPM_TOKEN 且声明 contents: write，一旦 tag 被移动（或 action
     被投毒），恶意代码就在发布环境里执行并读到令牌。钉 SHA 是标准的最小加固。 */
  const dir = join(root, '.github', 'workflows')
  const files = readdirSync(dir).filter((name) => /\.ya?ml$/.test(name))
  assert.ok(files.length > 0, '未找到任何工作流文件')
  const unpinned = []
  for (const name of files) {
    const doc = parse(readFileSync(join(dir, name), 'utf8'))
    for (const [jobId, job] of Object.entries(doc.jobs ?? {})) {
      for (const step of job.steps ?? []) {
        const uses = String(step.uses ?? '')
        if (!uses) continue
        if (uses.startsWith('./')) continue
        if (/@[0-9a-f]{40}$/.test(uses)) continue
        unpinned.push(`${name} / ${jobId}: ${uses}`)
      }
    }
  }
  assert.deepEqual(
    unpinned,
    [],
    '以下 uses 未钉到不可变的 commit SHA（tag 可被移动，持有 NPM_TOKEN 的发布流程尤其不能依赖它）:\n' +
      unpinned.join('\n'),
  )
})

test('工作流与包脚本引用的脚本、lib 模块和全部测试必须已被 git 跟踪（C-F07）', () => {
  const tracked = new Set(
    execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' })
      .split(/\r?\n/)
      .filter(Boolean),
  )
  const required = new Set()
  const pkg = JSON.parse(read('package.json'))
  for (const command of Object.values(pkg.scripts ?? {})) {
    for (const matched of String(command).matchAll(/scripts\/[A-Za-z0-9_./-]+\.(?:mjs|js|ts)/g)) {
      required.add(matched[0])
    }
  }
  for (const workflow of ['.github/workflows/ci.yml', '.github/workflows/release.yml']) {
    for (const matched of read(workflow).matchAll(/(?:node|tsx)\s+(scripts\/[A-Za-z0-9_./-]+\.(?:mjs|js|ts))/g)) {
      required.add(matched[1])
    }
  }
  for (const name of readdirSync(join(root, 'scripts', 'lib')).filter((f) => f.endsWith('.mjs'))) {
    required.add('scripts/lib/' + name)
  }
  for (const name of readdirSync(join(root, 'scripts')).filter((f) => f.endsWith('.test.mjs'))) {
    required.add('scripts/' + name)
  }
  // 手动浏览器验收的共享模块/依赖声明与仓库 issue 模板同样是交付必需文件：
  // 只收明确的运行模块与声明，不扫 __pycache__ 等忽略目录。
  for (const name of readdirSync(join(root, 'scripts', 'browser'))) {
    if (name.endsWith('.py') || name === 'requirements.txt') required.add('scripts/browser/' + name)
  }
  const issueTemplateDir = join(root, '.github', 'ISSUE_TEMPLATE')
  if (existsSync(issueTemplateDir)) {
    for (const name of readdirSync(issueTemplateDir)) {
      if (name.endsWith('.md')) required.add('.github/ISSUE_TEMPLATE/' + name)
    }
  }
  const missing = [...required].filter((rel) => !tracked.has(rel)).sort()
  assert.deepEqual(
    missing,
    [],
    '以下必需脚本/测试尚未被 git 跟踪，干净检出/CI 会缺失（集成者需 git add，修复者按约束不 stage）:\n' + missing.join('\n'),
  )
})
