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

test('engines.dsh 用 0.3.x 区间闭区间上界与 -0 下界，不接受宽松 <0.3.0 与 0.3.0 以下版本', () => {
  const declared = pkg.engines.dsh
  // 必须有闭区间上限（裸版本号与开区间 `<X` 都不合格）
  assert.match(declared, /<=0\.3\.99/, 'engines.dsh 上界必须是 <=0.3.99: ' + declared)
  // 下界必须是 >=0.3.0-0：字面 >=0.3.0 在宿主 includePrerelease 判定下会拒掉当前发布的 rc 线，
  // -0 表示放行 0.3.0 整条预发布线（alpha/rc/正式版）但仍拒绝一切 0.3.0 以下版本
  assert.match(declared, />=\s*0\.3\.0-0\b/, 'engines.dsh 下界必须是 >=0.3.0-0: ' + declared)
  // 退回宽松无下界写法会放行 0.3.0 以下版本，这里直接拦下
  assert.doesNotMatch(
    declared,
    /<\s*0\.4\.0\b(?!-)/,
    'engines.dsh 退回 <0.4.0 会放行 0.4.0 线: ' + declared,
  )
  assert.doesNotMatch(
    declared,
    /0\.2\.2-rc|0\.2\.3-alpha/,
    'engines.dsh 不得再声明 0.3.0 以下版本: ' + declared,
  )
})

/**
 * 精确语义的正反向守护。
 *
 * 本仓 devDependencies 没有 semver，CI 上也不保证有，所以这里实现一个只够用的比较器：
 * 按 spec 拆成 主.次.补 + 预发布标识，预发布按 §11.4 的规则比较（数字段按数值、
 * 字母段按字典序、数字段低于字母段、短的集合排在前）。它只服务这条断言，不冒充通用 semver。
 */
function parseVersion(text) {
  const m = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(text.trim())
  if (!m) throw new Error('无法解析版本: ' + text)
  return { main: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] ? m[4].split('.') : [] }
}

function compareVersions(a, b) {
  for (let i = 0; i < 3; i += 1) {
    if (a.main[i] !== b.main[i]) return a.main[i] < b.main[i] ? -1 : 1
  }
  if (a.pre.length === 0 || b.pre.length === 0) {
    return a.pre.length === b.pre.length ? 0 : a.pre.length === 0 ? 1 : -1
  }
  for (let i = 0; i < Math.max(a.pre.length, b.pre.length); i += 1) {
    const left = a.pre[i]
    const right = b.pre[i]
    if (left === undefined) return -1
    if (right === undefined) return 1
    const leftNumeric = /^\d+$/.test(left)
    const rightNumeric = /^\d+$/.test(right)
    if (leftNumeric && rightNumeric) {
      const diff = Number(left) - Number(right)
      if (diff !== 0) return diff < 0 ? -1 : 1
    } else if (leftNumeric !== rightNumeric) {
      return leftNumeric ? -1 : 1
    } else if (left !== right) {
      return left < right ? -1 : 1
    }
  }
  return 0
}

/** 把 `>=A <=B` / `>=A <B` 转成判定函数；本仓声明只用到这两种比较符。 */
function rangeChecker(range) {
  const lower = /^>=\s*(\S+)/.exec(range)
  const upperInclusive = /<=\s*(\S+)/.exec(range)
  const upperExclusive = /<\s*(\S+)/.exec(range)
  if (!lower) throw new Error('区间缺少 >= 下限: ' + range)
  const lowerBound = parseVersion(lower[1])
  const bound = upperInclusive ? { v: parseVersion(upperInclusive[1]), inclusive: true }
    : upperExclusive ? { v: parseVersion(upperExclusive[1]), inclusive: false }
    : null
  return (candidate) => {
    const v = parseVersion(candidate)
    if (compareVersions(v, lowerBound) < 0) return false
    if (!bound) return true
    const cmp = compareVersions(v, bound.v)
    return bound.inclusive ? cmp <= 0 : cmp < 0
  }
}

test('engines.dsh 精确语义：正向必收，反向必拒', () => {
  const accept = rangeChecker(pkg.engines.dsh)
  // 正向：0.3.0 整条预发布线（alpha/rc）与正式版到 0.3.99
  for (const v of ['0.3.0-alpha.1', '0.3.0-rc.1', '0.3.0-rc.2', '0.3.0', '0.3.99']) {
    assert.ok(accept(v), 'engines.dsh 应当接受 ' + v + '（声明: ' + pkg.engines.dsh + '）')
  }
  // 反向：0.3.0 以下全部拒绝（-0 下界的意义），以及超过 0.3.99 的版本
  for (const v of ['0.2.3-alpha.4', '0.2.2-rc.5', '0.2.2-rc.1', '0.3.100', '0.4.0']) {
    assert.ok(!accept(v), 'engines.dsh 不应接受 ' + v + '（声明: ' + pkg.engines.dsh + '）')
  }
})

test('verify 链路必须真的执行同名优先级实测脚本', () => {
  assert.match(
    String(pkg.scripts?.verify ?? ''),
    /check-same-name-priority\.mjs/,
    'package.json 的 verify 未执行 scripts/check-same-name-priority.mjs',
  )
})
