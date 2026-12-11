/**
 * 客户端 require 放行集门禁（S3-6）。
 *
 * 放行集只能是 dependencies ∪ peerDependencies ∪ dsh.client.inject。
 * 把 devDependencies 也算进去，等于放行 typescript / @types/node 这类
 * 只在开发期存在的包——产物真 require 了它们，宿主模块表里没有，整个
 * client factory 会加载失败、面板静默消失。
 *
 * 本用例在临时目录里复刻真实仓库的四个文件，把 require('typescript') 注入产物，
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

test('未注入的对照组必须通过', (t) => {
  const dir = cloneRepo()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  assert.deepEqual(clientIssues(dir), [])
})
