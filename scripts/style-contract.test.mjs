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

test('真实源码与产物都必须通过新契约', () => {
  for (const file of ['src/client.js', 'lib/client.js']) {
    const issues = SkillContractChecker.styleContractIssues(readFileSync(join(root, file), 'utf8'))
    assert.deepEqual(issues, [], file + ' 未满足样式回收契约: ' + issues.join('; '))
  }
})
