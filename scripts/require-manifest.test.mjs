/**
 * 客户端 require 放行集门禁（S3-6）。
 *
 * 放行集只能是 dsh.client.inject ∪ dsh.client.external（react 由宿主全局提供，单列豁免）。
 * 把 dependencies / peerDependencies 也算进去，等于放行只在 Host 侧存在的包——
 * 产物真 require 了它们，浏览器模块表里没有，整个 client factory 会加载失败、
 * 面板静默消失。devDependencies 同理且更严格。
 *
 * 本用例在临时目录里复刻真实仓库的四个文件，分别把 require('typescript')
 * （仅 devDependencies）与 require('yaml')（仅 dependencies）注入产物，
 * 断言门禁必须报错；未注入的对照组必须通过。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SkillContractChecker } from './lib/contract.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

/** 复刻 checkClientArtifact 依赖的最小文件集合。 */
function cloneRepo() {
  const dir = mkdtempSync(join(tmpdir(), 'sp-require-'))
  for (const rel of ['package.json', 'cordis.patch.yml', 'src/client.js', 'lib/client.js', 'icon.png']) {
    cpSync(join(root, rel), join(dir, rel))
  }
  cpSync(join(root, 'locale'), join(dir, 'locale'), { recursive: true })
  return dir
}

function clientIssues(dir) {
  return new SkillContractChecker(dir).checkClientArtifact()
    .filter((r) => r.ok === false)
    .map((r) => r.file + ': ' + r.error)
}

test('产物 require 了仅 devDependencies 的包时必须失败', (t) => {
  const dir = cloneRepo()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const target = join(dir, 'lib/client.js')
  const code = readFileSync(target, 'utf8')
  writeFileSync(target, code.replace('factory: (require) => {', "factory: (require) => {\n    var devOnlyProbe = require('typescript');"))
  const issues = clientIssues(dir)
  assert.ok(
    issues.some((i) => i.includes('typescript')),
    'devDependencies 里的包被放行了，门禁没有抓住: ' + JSON.stringify(issues),
  )
})

test('产物 require 了仅 dependencies 的包时必须失败（浏览器模块表不因 Host 依赖物化）', (t) => {
  const dir = cloneRepo()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const target = join(dir, 'lib/client.js')
  const code = readFileSync(target, 'utf8')
  writeFileSync(target, code.replace('factory: (require) => {', "factory: (require) => {\n    var hostOnlyProbe = require('yaml');"))
  const issues = clientIssues(dir)
  assert.ok(
    issues.some((i) => i.includes('yaml')),
    'dependencies 里的包被放行了，门禁没有抓住: ' + JSON.stringify(issues),
  )
})

test('dsh.client.external 的子路径按包名放行', (t) => {
  const dir = cloneRepo()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const pkgPath = join(dir, 'package.json')
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
  pkg.dsh.client.external = ['@scope/provider/client', 'plain-dep/sub']
  writeFileSync(pkgPath, JSON.stringify(pkg, null, 2))
  const target = join(dir, 'lib/client.js')
  const code = readFileSync(target, 'utf8')
  writeFileSync(target, code.replace(
    'factory: (require) => {',
    "factory: (require) => {\n    var a = require('@scope/provider');\n    var b = require('plain-dep');",
  ))
  assert.deepEqual(clientIssues(dir), [])
})

test('未注入的对照组必须通过', (t) => {
  const dir = cloneRepo()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  assert.deepEqual(clientIssues(dir), [])
})

test('模板字面量、注释隔开实参、常量拼接与别名 require 都必须被拒绝', (t) => {
  const snippets = [
    "var bad = require(`typescript`);",
    "var bad = require(/* c */ 'typescript');",
    "var bad = require('type' + 'script');",
    "const r = require; var bad = r('typescript');",
  ]
  for (const snippet of snippets) {
    const dir = cloneRepo()
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const target = join(dir, 'lib/client.js')
    const code = readFileSync(target, 'utf8')
    const replaced = code.replace('factory: (require) => {', 'factory: (require) => {\n    ' + snippet)
    assert.notEqual(replaced, code, '注入锚点必须存在')
    writeFileSync(target, replaced)
    const issues = clientIssues(dir)
    assert.ok(
      issues.some((i) => i.includes('typescript')),
      snippet + ' 未被门禁拒绝: ' + JSON.stringify(issues),
    )
  }
})

test('require.resolve 与动态 import() 同样必须进入 require 放行集', (t) => {
  const snippets = [
    ["var bad = require.resolve('yaml');", 'yaml'],
    ['var bad = import("typescript");', 'typescript'],
    ["const r = require; var bad = r.resolve('yaml');", 'yaml'],
  ]
  for (const [snippet, pkgName] of snippets) {
    const dir = cloneRepo()
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const target = join(dir, 'lib/client.js')
    const code = readFileSync(target, 'utf8')
    const replaced = code.replace('factory: (require) => {', 'factory: (require) => {\n    ' + snippet)
    assert.notEqual(replaced, code, '注入锚点必须存在')
    writeFileSync(target, replaced)
    const issues = clientIssues(dir)
    assert.ok(
      issues.some((i) => i.includes(pkgName)),
      snippet + ' 未被门禁拒绝: ' + JSON.stringify(issues),
    )
  }
})

test('require.resolve 与 import() 的实参无法静态判定时必须明确报错', (t) => {
  const snippets = [
    'var bad = require.resolve(someDynamicName);',
    'var bad = import(someDynamicName);',
  ]
  for (const snippet of snippets) {
    const dir = cloneRepo()
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const target = join(dir, 'lib/client.js')
    const code = readFileSync(target, 'utf8')
    writeFileSync(target, code.replace('factory: (require) => {', 'factory: (require) => {\n    ' + snippet))
    const issues = clientIssues(dir)
    assert.ok(
      issues.some((i) => /无法静态判定|动态/.test(i)),
      snippet + ' 必须明确报错而不是被忽略: ' + JSON.stringify(issues),
    )
  }
})

test('注释与字符串中的 require 不算依赖且动态实参必须失败', (t) => {
  const benign = [
    "// require('missing')",
    "var s = \"require('missing')\";",
    "var t = `require('missing')`;",
  ]
  for (const snippet of benign) {
    const dir = cloneRepo()
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const target = join(dir, 'lib/client.js')
    const code = readFileSync(target, 'utf8')
    writeFileSync(target, code.replace('factory: (require) => {', 'factory: (require) => {\n    ' + snippet))
    assert.deepEqual(clientIssues(dir), [], snippet + ' 是注释/字符串，不得被误报')
  }
  const dir = cloneRepo()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const target = join(dir, 'lib/client.js')
  const code = readFileSync(target, 'utf8')
  writeFileSync(target, code.replace(
    'factory: (require) => {',
    'factory: (require) => {\n    var bad = require(someDynamicName);',
  ))
  const issues = clientIssues(dir)
  assert.ok(
    issues.some((i) => /无法静态判定|动态/.test(i)),
    '动态实参必须明确报错而不是忽略: ' + JSON.stringify(issues),
  )
})
