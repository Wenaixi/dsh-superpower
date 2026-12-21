/**
 * settings.configure({ auto: false }) 注册契约。
 *
 * 插件在 plugins.bundle.config 自带配置面板，必须关闭宿主 Settings 的自动生成页，
 * 否则客户端一旦消费自动页就会出现第二份入口。settings 是可选服务：
 * 缺失时插件照常提供技能，存在时必须注册且 owner 是插件自己的 fiber。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import superpowersPlugin from '../lib/superpowers.js'
import { freshRegistry } from './lib/harness-common.mjs'

test('自带配置面板的插件关闭 settings 自动页，并在卸载时释放注册', async () => {
  const ctx = await freshRegistry()
  const calls = []
  let disposed = false
  ctx.provide('settings', {
    configure: (presentation, owner) => {
      calls.push({ presentation, owner })
      return () => { disposed = true }
    },
  })

  const fiber = await ctx.plugin(superpowersPlugin, { providerName: 'superpowers' })
  // inject 子级 fiber 在微任务里加载，让出一拍再断言
  await new Promise((resolve) => setTimeout(resolve, 0))

  assert.equal(calls.length, 1, '必须注册且只注册一次')
  assert.deepEqual(calls[0].presentation, { auto: false })
  assert.equal(calls[0].owner, fiber, 'owner 必须是插件自己的 fiber')

  await fiber.dispose()
  assert.equal(disposed, true, '卸载时必须执行 configure 返回的 disposer')
})

test('settings 缺失时插件照常加载并注册技能', async () => {
  const ctx = await freshRegistry()
  const fiber = await ctx.plugin(superpowersPlugin, { providerName: 'superpowers' })
  const candidates = await ctx.skills.list()
  assert.equal(candidates.length, 15, '没有 settings 服务也必须正常提供 15 个技能')
  await fiber.dispose()
})
