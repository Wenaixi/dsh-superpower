/**
 * 徽章门禁的契约测试。
 *
 * --check 过去只做同源比对：徽章被删掉或格式变化时 rewriteReadme 无事可做，
 * before === after，于是静默记「已是最新」。这里钉住「先数徽章」这一步，
 * 让缺失与格式变化都算作 drift。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { badgeText, countDshBadges, reviewReadme, rewriteReadme } from './update-badges.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

const MARKDOWN =
  '[![DSH](https://img.shields.io/badge/DSH-0.3.x-7c3aed)](https://github.com/deepseek-ai/deepseek-harness)'
const HTML =
  '<a href="https://github.com/deepseek-ai/deepseek-harness"><img src="https://img.shields.io/badge/DSH-0.3.x-7c3aed?style=flat-square" alt="DSH"></a>'

test('badgeText 是 engines.dsh 到徽章文本的唯一推导：各形态逐条钉住', () => {
  /* --check 与 README 同源：映射写错时两边一起错，门禁永远绿。
     这里直接钉住每种区间形态的推导结果。 */
  const cases = [
    ['>=0.3.0-0 <=0.3.99', '0.3.x'],
    ['>=0.3.0-0 <=0.4.99', '0.4.x'],
    ['>=0.3.0-0 <=0.3.0-rc.1', '0.3.0-rc.1'],
    ['<0.3.0', '0.3.x'],
    ['<0.3.0-0', '0.2.x'],
    ['>=0.3.0-0', '0.3.0-0+'],
    ['', null],
  ]
  for (const [range, expected] of cases) {
    assert.equal(
      badgeText(range),
      expected,
      `badgeText(${JSON.stringify(range)}) 应为 ${JSON.stringify(expected)}`,
    )
  }
})

test('当前 package.json 的 engines.dsh 推导为 0.3.x', () => {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  assert.equal(badgeText(pkg.engines.dsh), '0.3.x')
})

test('Markdown 与 HTML 两种形态的 DSH 徽章都能被数到', () => {
  assert.equal(countDshBadges(`# 标题\n\n${MARKDOWN}\n`), 1)
  assert.equal(countDshBadges(`# 标题\n\n${HTML}\n`), 1)
  assert.equal(countDshBadges(`${MARKDOWN} ${HTML}`), 2)
})

test('徽章缺失时计数为 0，--check 才能据此报 drift', () => {
  assert.equal(countDshBadges('# 标题\n\n没有徽章\n'), 0)
})

test('徽章格式变化（链接目标被改掉）同样计 0，不得静默放行', () => {
  assert.equal(countDshBadges(MARKDOWN.replace('deepseek-harness', 'other-repo')), 0)
  assert.equal(countDshBadges(HTML.replace('deepseek-harness', 'other-repo')), 0)
})

test('rewriteReadme 对已是最新的徽章幂等', () => {
  const text = `# 标题\n\n${MARKDOWN}\n`
  assert.equal(rewriteReadme(text, '0.3.x'), text)
})

test('reviewReadme 区分缺徽章、格式变化、版本漂移与已最新四种状态', () => {
  const current = `# 标题\n\n${MARKDOWN}\n`

  // 已最新：无漂移，文本原样返回
  assert.deepEqual(reviewReadme(current, '0.3.x'), { drift: false, next: current, reason: 'current' })

  // 缺徽章：必须报 drift，否则 --check 会把它记成「已是最新」
  const missing = '# 标题\n\n没有徽章\n'
  assert.deepEqual(reviewReadme(missing, '0.3.x'), { drift: true, next: missing, reason: 'missing' })

  // 格式变化：链接目标被改掉后徽章不再可识别，同样是 missing 而不是静默放行
  const mangled = `# 标题\n\n${MARKDOWN.replace('deepseek-harness', 'other-repo')}\n`
  assert.deepEqual(reviewReadme(mangled, '0.3.x'), { drift: true, next: mangled, reason: 'missing' })

  // 版本漂移：徽章可识别但落后，给出可写回的新文本
  const stale = reviewReadme(current, '0.4.0')
  assert.equal(stale.drift, true)
  assert.equal(stale.reason, 'stale')
  assert.match(stale.next, /DSH-0\.4\.0-/)
})

/**
 * --check 的退出码就是 CI 的判据（ci.yml 与 release.yml 都直接跑
 * `node scripts/update-badges.mjs --check`），但上面的纯函数用例覆盖不到
 * main() 的 drift 汇总与 process.exit(1)。这里在临时树里复制真实 CLI，
 * 分别构造缺失、落后、最新三种 README，钉住退出码与 stderr 给出的原因。
 */
function makeCliTree(readmeText) {
  const tmp = mkdtempSync(join(tmpdir(), 'sp-badges-'))
  mkdirSync(join(tmp, 'scripts'), { recursive: true })
  copyFileSync(join(root, 'scripts', 'update-badges.mjs'), join(tmp, 'scripts', 'update-badges.mjs'))
  writeFileSync(join(tmp, 'package.json'), JSON.stringify({ engines: { dsh: '>=0.3.0-0 <=0.3.99' } }))
  writeFileSync(join(tmp, 'README.md'), readmeText)
  return tmp
}

test('update-badges --check 退出码：徽章缺失与版本落后必须是 1，已最新才是 0', () => {
  const cases = [
    ['徽章缺失', '# 标题\n\n没有徽章\n', 1, /未找到可识别的 DSH 徽章/],
    ['版本落后', `# 标题\n\n${MARKDOWN.replace('0.3.x', '0.2.1')}\n`, 1, /徽章与 engines\.dsh 不一致/],
    ['已最新', `# 标题\n\n${MARKDOWN}\n`, 0, /全部一致/],
  ]
  for (const [name, readme, expectedCode, expectedOutput] of cases) {
    const tmp = makeCliTree(readme)
    try {
      const run = spawnSync(process.execPath, ['scripts/update-badges.mjs', '--check'], {
        cwd: tmp,
        encoding: 'utf8',
      })
      const output = (run.stdout || '') + (run.stderr || '')
      assert.equal(run.status, expectedCode, `${name} 的退出码应为 ${expectedCode}\n${output}`)
      assert.match(output, expectedOutput, `${name} 必须说明原因\n${output}`)
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  }
})
