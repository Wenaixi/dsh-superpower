/**
 * 样式注入与回收契约门禁的可失败检验（S2-1）。
 *
 * 宿主唯一实现是 dsh-client-ui-renderer 的 src/client/styles/document-styles.ts：
 * 标记为 data-plugin(owner) + data-path(path)，它只回收自己 records 内的节点，
 * 不扫描 DOM，也不存在 data-plugin-css 这套 API。
 * 因此门禁必须：(a) 要求这对真实标记；(b) 要求 disposer 内删除自己的节点；
 * (c) 不能被注释里的字面量满足（旧规则会被注释骗过，等于永不失败）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SkillContractChecker } from './lib/contract.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

test('旧实现（只有 data-plugin-css、无 disposer）必须被判失败', () => {
  const legacy = [
    'var tag = document.querySelector(\'style[data-plugin-css="pkg/x.css"]\');',
    'if (!tag) {',
    "  tag = document.createElement('style');",
    '  tag.dataset.plugin = PACKAGE_NAME;',
    '  tag.dataset.pluginCss = CSS_ID;',
    '  document.head.appendChild(tag);',
    '}',
    'tag.textContent = CSS;',
  ].join('\n')
  const issues = SkillContractChecker.styleContractIssues(legacy)
  assert.ok(issues.length > 0, '旧实现的伪契约没有被门禁抓住')
  assert.ok(issues.some((i) => i.includes('data-plugin-css')), '未报出宿主不存在的 data-plugin-css: ' + issues.join('; '))
})

test('标记只出现在注释里时必须判失败（旧规则曾被注释满足）', () => {
  const commentOnly = [
    '/* 官方样式注入契约：style[data-plugin-css="<包名>/<文件名>"]，宿主据此回收 */',
    "var tag = document.createElement('style');",
    'document.head.appendChild(tag);',
    'tag.textContent = CSS;',
  ].join('\n')
  const issues = SkillContractChecker.styleContractIssues(commentOnly)
  assert.ok(issues.length > 0, '注释里的字面量仍然满足了门禁')
})

test('删除 disposer 里的 remove、但在别处留一个 remove() 时必须判失败', () => {
  // 唯一的 .remove() 发生在 ctx.effect 注册之前：它不是样式节点的回收 disposer。
  // 旧规则全文匹配 .remove()，因此对这种源码仍然全绿。
  const strayRemove = [
    "var stale = document.createElement('style');",
    'stale.remove(); // 唯一一处 remove，但不在下面的 disposer 里',
    'ctx.effect(() => {',
    "  var tag = document.createElement('style');",
    '  tag.dataset.plugin = PACKAGE_NAME;',
    '  tag.dataset.path = CSS_ID;',
    '  document.head.appendChild(tag);',
    '  return () => {};',
    "}, 'superpowers: panel styles');",
  ].join('\n')
  const issues = SkillContractChecker.styleContractIssues(strayRemove)
  assert.ok(
    issues.some((i) => i.includes('disposer 内未删除自己的样式节点')),
    '别处的 .remove() 仍然满足了门禁: ' + issues.join('; ')
  )
})

test('effect 内 disposer 之前先 remove 一次、disposer 为空时必须判失败', () => {
  // 600 字符窗口里同时出现 return () => 与 .remove()，旧规则因此全绿；
  // 但那次 remove 发生在注册 disposer 之前，卸载时并不会回收节点。
  const removeBeforeDisposer = [
    'ctx.effect(() => {',
    "  var tag = document.createElement('style');",
    '  tag.dataset.plugin = PACKAGE_NAME;',
    '  tag.dataset.path = CSS_ID;',
    '  document.head.appendChild(tag);',
    '  tag.remove(); // 复用旧节点时的清理，不是卸载回收',
    '  return () => {};',
    "}, 'superpowers: panel styles');",
  ].join('\n')
  const issues = SkillContractChecker.styleContractIssues(removeBeforeDisposer)
  assert.ok(
    issues.some((i) => i.includes('disposer 内未删除自己的样式节点')),
    'disposer 之前的 .remove() 仍然满足了门禁: ' + issues.join('; ')
  )
})

test('真实源码与产物都必须通过新契约', () => {
  for (const file of ['src/client.js', 'lib/client.js']) {
    const issues = SkillContractChecker.styleContractIssues(readFileSync(join(root, file), 'utf8'))
    assert.deepEqual(issues, [], file + ' 未满足样式回收契约: ' + issues.join('; '))
  }
})

/**
 * var(--dsw-*) 令牌校验：宿主没有 --dsw-alias-error（真实名是
 * --dsw-alias-state-error-primary）。拼错时浏览器静默丢弃整条声明，
 * 只有门禁能把它拦下来。
 */
const styleEffectWith = (css) => [
  'ctx.effect(() => {',
  "  var tag = document.createElement('style');",
  '  tag.dataset.plugin = PACKAGE_NAME;',
  '  tag.dataset.path = CSS_ID;',
  '  document.head.appendChild(tag);',
  '  tag.textContent = ' + JSON.stringify(css) + ';',
  '  return () => tag.remove();',
  "}, 'superpowers: panel styles');",
].join('\n')

test('不存在的 --dsw-* 令牌必须判失败', () => {
  const issues = SkillContractChecker.styleContractIssues(
    styleEffectWith('.x{color:var(--dsw-alias-error)}'),
  )
  assert.ok(
    issues.some((i) => i.includes('--dsw-alias-error')),
    '拼错的令牌没有被门禁抓住: ' + issues.join('; '),
  )
})

test('已核实的 --dsw-* 令牌必须通过', () => {
  const issues = SkillContractChecker.styleContractIssues(
    styleEffectWith('.x{color:var(--dsw-alias-state-error-primary)}'),
  )
  assert.deepEqual(issues, [], '真实令牌被误判: ' + issues.join('; '))
})

test('字符串诱饵不能骗过样式回收门禁', () => {
  // 没有任何真实 ctx.effect / dataset 赋值 / appendChild / .remove()，
  // 旧实现的字符串窗口会被引号里的字面量满足而假绿。
  const decoy = [
    'function fake() {',
    '  var s = "ctx.effect(() => { data-plugin= data-path= return () => { tag.remove(); } })";',
    "  var doc = { createElement: () => ({ remove() {} }), head: { appendChild() {} } };",
    '}',
  ].join('\n')
  const issues = SkillContractChecker.styleContractIssues(decoy)
  assert.ok(issues.length > 0, '字符串诱饵仍被当成合法样式回收契约')
})

test('effect 内合法增长超过 600 字符窗口仍必须通过', () => {
  const grown = [
    'ctx.effect(() => {',
    "  var tag = document.createElement('style');",
    '  tag.dataset.plugin = PACKAGE_NAME;',
    '  tag.dataset.path = CSS_ID;',
    '  document.head.appendChild(tag);',
    "  var legalPadding = '" + 'x'.repeat(320) + "';",
    "  tag.textContent = '.x{color:var(--dsw-alias-label-primary)}';",
    '  return () => tag.remove();',
    "}, 'superpowers: panel styles');",
  ].join('\n')
  const issues = SkillContractChecker.styleContractIssues(grown)
  assert.deepEqual(issues, [], '合法增长不应因 600 字符窗口误报: ' + issues.join('; '))
})

test('字符串中的 //、/* 与令牌不得被误剥', () => {
  const tricky = styleEffectWith('.x{background:url("https://example.invalid/a//b");/* not a comment */color:var(--dsw-alias-state-error-primary)}')
  assert.deepEqual(
    SkillContractChecker.styleContractIssues(tricky),
    [],
    '字符串里的 // 与 /* 不得被当成注释剥掉',
  )
  const unknown = styleEffectWith('.x{background:url("https://example.invalid/a//b");color:var(--dsw-bogus-token)}')
  const issues = SkillContractChecker.styleContractIssues(unknown)
  assert.ok(
    issues.some((i) => i.includes('--dsw-bogus-token')),
    '字符串里的未知令牌仍必须被判失败: ' + issues.join('; '),
  )
})
