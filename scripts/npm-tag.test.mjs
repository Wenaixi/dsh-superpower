/**
 * npm dist-tag 判定的契约测试。
 *
 * release.yml 用 npm-tag.mjs 决定 npm publish 的 --tag：
 * -dsh.N 必须走 dsh，预发布（alpha/rc）走 next，只有正式版能占 latest。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { npmTagFor } from './npm-tag.mjs'

test('-dsh.N 演进线走 dsh 标签，不抢占 latest', () => {
  assert.equal(npmTagFor('8.1.9-dsh.1'), 'dsh')
  assert.equal(npmTagFor('6.3.0-dsh.6'), 'dsh')
})

test('正式版走 latest，预发布走 next 不抢占 latest', () => {
  assert.equal(npmTagFor('8.1.9'), 'latest')
  assert.equal(npmTagFor('0.3.0-rc.1'), 'next')
  assert.equal(npmTagFor('8.2.0-alpha.2'), 'next')
  assert.equal(npmTagFor('8.2.0-rc.1'), 'next')
})

test('空版本号必须报错而不是猜一个标签', () => {
  assert.throws(() => npmTagFor(''))
  assert.throws(() => npmTagFor(undefined))
})
