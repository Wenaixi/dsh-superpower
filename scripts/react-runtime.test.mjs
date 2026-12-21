/**
 * 浏览器 React 运行时门禁：声明必须落在宿主实际供给的 React 19.3 线。
 *
 * 为什么需要它：client.js 里的 `require('react')` 由宿主
 * `@deepseek-ai/dsh-client-ui-react` 一行经 provides 供给，插件自己不打包 React。
 * 于是 peer 声明不会在运行时被读取，写成旧版本也不会有任何报错——现存门禁里
 * checkClientArtifact 更是把 react 整个豁免在放行集之外（见 contract.mjs 的
 * 「react 及其子路径由宿主全局提供」例外）。
 * 后果是：声明静默倒退、安装期 pnpm 按旧 peer 拉一份 React 18 进依赖图，
 * 而宿主跑的是 19，两边类型与行为分叉，且没有任何一道闸门报红。
 *
 * 判据来源：DSH 0.3.0-rc.1 的 dsh-client-ui-react/package.json 中
 * `react` 与 `react-dom` 均为 `^19.3.1`；官方升级指引
 * v0.2.3-alpha.2/react-19-client-runtime 明言「不再支持 React 18」。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

/** 宿主 React 版本下限，取自 dsh-client-ui-react 的 peer 声明。 */
const REACT_FLOOR = [19, 3, 1]

/**
 * 取版本区间的下界。
 *
 * 只认 `^x.y.z` / `~x.y.z` / `>=x.y.z` / `x.y.z` 四种写法——本仓声明风格就是这四种，
 * 引入 semver 依赖只为解析一串数字不划算。写法超出这四种时返回 null，
 * 由断言直接判失败，避免「解析不了就放过」的静默放行。
 */
function lowerBound(range) {
  if (typeof range !== 'string') return null
  const match = range.trim().match(/^(?:\^|~|>=|\s*)?(\d+)\.(\d+)\.(\d+)/)
  if (match === null) return null
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

/** 下界必须落在 React 19.3.1 线上：主版本为 19，且不低于 19.3.1。 */
function assertOnReact19Line(field, range) {
  assert.equal(typeof range, 'string', field + ' 的版本区间必须是字符串: ' + JSON.stringify(range))
  /* 复合区间必须逐个子句判定：只读开头一段时，'^19.3.1 || ^18.2.0'
     会被读成 19 线并全绿，而备选的 18 线恰恰是宿主不支持的。 */
  const clauses = range.split('||').map((clause) => clause.trim()).filter(Boolean)
  assert.ok(clauses.length > 0, field + ' 的版本区间为空: ' + JSON.stringify(range))
  for (const clause of clauses) {
    const bound = lowerBound(clause)
    assert.notEqual(bound, null, field + ' 的版本区间无法解析: ' + JSON.stringify(clause))
    assert.equal(bound[0], 19, field + ' 主版本必须是 19（宿主只供给 React 19 线）: ' + clause)
    const belowFloor =
      bound[1] < REACT_FLOOR[1] ||
      (bound[1] === REACT_FLOOR[1] && bound[2] < REACT_FLOOR[2])
    assert.equal(belowFloor, false, field + ' 低于宿主实际版本 ' + REACT_FLOOR.join('.') + ': ' + clause)
  }
}

test('复合区间的每个子句都必须落在 19.3.1 线：|| 备选 18 线必须判失败', () => {
  assert.throws(
    () => assertOnReact19Line('probe', '^19.3.1 || ^18.2.0'),
    /主版本必须是 19/,
    '|| 后备的 18 线被忽略了',
  )
  // 正对照：两个子句都在 19.3.1 线上时仍然通过
  assertOnReact19Line('probe', '^19.3.1 || ^19.4.0')
})

test('peerDependencies.react 必须落在 ^19.3.1 线', () => {
  const declared = pkg.peerDependencies?.react
  assert.equal(typeof declared, 'string', '缺少 peerDependencies.react 声明')
  assertOnReact19Line('peerDependencies.react', declared)
})

test('peerDependencies.react-dom 若存在也必须落在 ^19.3.1 线', () => {
  const declared = pkg.peerDependencies?.['react-dom']
  // react-dom 由宿主的同一行供给；本仓 client 不直接用，可以不存在。
  // 一旦有人加上它，声明必须与宿主同步，否则是同一类静默分叉。
  if (declared === undefined) return
  assertOnReact19Line('peerDependencies.react-dom', declared)
})

test('devDependencies 里的 react 若存在同样必须是 19 线', () => {
  const declared = pkg.devDependencies?.react
  // 本仓 client.js 由 build-client 原样复制、不经 tsc，单测里 React 是沙箱 stub，
  // 所以这里不需要 dev 版 React。只有真的补了才检查，防止补进来一份旧的。
  if (declared === undefined) return
  assertOnReact19Line('devDependencies.react', declared)
})

test('@types/react 若存在必须落在 ~19.3 线', () => {
  for (const field of ['@types/react', '@types/react-dom']) {
    const declared = pkg.devDependencies?.[field]
    if (declared === undefined) continue
    const bound = lowerBound(declared)
    assert.notEqual(bound, null, field + ' 的版本区间无法解析: ' + JSON.stringify(declared))
    assert.equal(bound[0], 19, field + ' 主版本必须是 19: ' + declared)
    assert.equal(bound[1] >= 3, true, field + ' 不得低于 19.3: ' + declared)
  }
})

test('客户端产物确实 require 了 react，声明不是摆设', () => {
  // 声明与代码必须互相对得上：react 这条 peer 存在的唯一理由就是下面这个 require。
  // 若哪天 client 不再用 React，这条 peer 应该一起删掉，而不是留下一条无人使用的声明。
  const source = readFileSync(join(root, 'lib', 'client.js'), 'utf8')
  assert.match(
    source,
    /require\(\s*'react'\s*\)/,
    'lib/client.js 未 require react，peerDependencies.react 失去依据（若已移除 React 用法，请同时删除该 peer）',
  )
})
