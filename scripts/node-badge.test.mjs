/**
 * Node 徽章与 engines.node 的同源门禁。
 *
 * 为什么需要它：engines.node 是「这个包能在什么 Node 上跑」的声明，两份 README 的
 * Node 徽章是给人看的第一印象。徽章是手写的，update-badges.mjs 只管 DSH 徽章，
 * 引擎区间一变，徽章就会静默说谎（历史上就出现过徽章落后于声明）。
 * 与 docs-sync.test.mjs 守 engines.dsh 同值同一思路：声明与展示必须同源。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

const NODE_BADGE_RE = /\[!\[Node\]\(https:\/\/img\.shields\.io\/badge\/node-([^)]+)\)\]/g

/**
 * shields.io 徽章路径段的逆变换。
 * 路径段形如 `<转义后的文本>-<颜色>`：文本里的 `-` 写成 `--`、`_` 写成 `__`、
 * 空格与 `|`/`>`/`^` 等字符做 URI 编码，颜色是最后一个未转义 `-` 之后的部分。
 */
export function decodeNodeBadge(segment) {
  const split = segment.lastIndexOf('-')
  if (split <= 0) throw new Error('徽章路径段缺少颜色后缀: ' + segment)
  return decodeURIComponent(segment.slice(0, split))
    .replace(/--/g, '-')
    .replace(/__/g, '_')
}

/** 数一个 README 里的 Node 徽章；恰好一个才谈得上同源比对。 */
export function countNodeBadges(text) {
  return text.match(NODE_BADGE_RE)?.length ?? 0
}

test('README.md 与 README.zh.md 的 Node 徽章与 package.json 的 engines.node 同源', () => {
  const declared = pkg.engines?.node
  assert.equal(typeof declared, 'string', 'package.json 缺少 engines.node 声明')
  for (const readme of ['README.md', 'README.zh.md']) {
    const text = readFileSync(join(root, readme), 'utf8')
    assert.equal(countNodeBadges(text), 1, readme + ' 应恰好有一个 Node 徽章')
    const segment = [...text.matchAll(NODE_BADGE_RE)][0][1]
    assert.equal(
      decodeNodeBadge(segment),
      declared,
      readme + ' 的 Node 徽章与 engines.node 不一致（应为 ' + declared + '）',
    )
  }
})

test('Node 徽章解码可直接从 shields.io 转义还原出版本区间', () => {
  // 与 README 里当前的写法一致：^24.22.3 || >=26.13.1，颜色 5FA04E
  assert.equal(
    decodeNodeBadge('%5E24.22.3%20%7C%7C%20%3E%3D26.13.1-5FA04E'),
    '^24.22.3 || >=26.13.1',
  )
  // shields.io 的 `--` / `__` 转义
  assert.equal(decodeNodeBadge('a--b__c-green'), 'a-b_c')
})
