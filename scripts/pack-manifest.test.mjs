/**
 * 发布包文件清单契约（S2-2）。
 *
 * 两份 README 都用相对链接指向 ./CHANGELOG.md 与 ./CONTRIBUTING.md。
 * 只要链接还在，这两个文件就必须真的进 tarball，否则 npm / GitHub 直装用户点链接必 404。
 * 断言直接对 npm pack --dry-run 的真实清单，而不是读 package.json 的 files 字段：
 * files 写对了却没进包（被 .npmignore 或规则覆盖）正是要抓的形态。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

/** 跑一次 pack 试运行，返回合并后的清单文本（npm 把 notice 写 stderr）。 */
function packListing() {
  const res = spawnSync('npm', ['pack', '--dry-run', '--ignore-scripts'], {
    cwd: root,
    encoding: 'utf8',
    shell: process.platform === 'win32',
  })
  assert.equal(res.status, 0, 'npm pack --dry-run 失败: ' + (res.stderr ?? ''))
  return (res.stdout ?? '') + (res.stderr ?? '')
}

test('README 相对链接指向的 CHANGELOG/CONTRIBUTING 必须出现在 pack 清单里', () => {
  const listing = packListing()
  const missing = []
  for (const file of ['CHANGELOG.md', 'CONTRIBUTING.md']) {
    for (const readme of ['README.md', 'README.zh.md']) {
      const text = readFileSync(join(root, readme), 'utf8')
      if (!text.includes('(./' + file + ')')) continue
      const hits = listing.split(file).length - 1
      if (hits < 1) missing.push(readme + ' -> ./' + file)
    }
  }
  assert.deepEqual(missing, [], '以下相对链接的目标不在 tarball 里: ' + missing.join(', '))
})
