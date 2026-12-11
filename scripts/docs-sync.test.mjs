/**
 * 版本声明与门禁接线的一致性检查（S2-3 / S2-5）。
 *
 * S2-3：engines.dsh 是宿主唯一判定依据，README 与兼容性文档必须与 package.json 同值，
 *       否则用户按文档装包会被宿主静默跳过。
 * S2-5：同名优先级实测脚本必须真的被执行，只断言文件存在等于没接线。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

test('engines.dsh 在 package.json / README.zh.md / docs/compatibility.md 三处同值', () => {
  const declared = pkg.engines?.dsh
  assert.equal(typeof declared, 'string')
  const sites = ['README.zh.md', 'docs/compatibility.md']
  for (const rel of sites) {
    const text = readFileSync(join(root, rel), 'utf8')
    assert.ok(
      text.includes(declared),
      rel + ' 未出现与 package.json 相同的 engines.dsh 声明: ' + declared,
    )
  }
})

test('engines.dsh 必须有上界，不能钉死在当前运行版本', () => {
  assert.match(pkg.engines.dsh, /<\d/, 'engines.dsh 缺少上界: ' + pkg.engines.dsh)
})

test('verify 链路必须真的执行同名优先级实测脚本', () => {
  assert.match(
    String(pkg.scripts?.verify ?? ''),
    /check-same-name-priority\.mjs/,
    'package.json 的 verify 未执行 scripts/check-same-name-priority.mjs',
  )
})
