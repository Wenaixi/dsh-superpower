/**
 * @wenaixi/dsh-superpower — 技能开关端到端实测
 *
 * 在真实的 SkillRegistry 上验证四件事：
 * 1. 默认配置下 15 个技能全部可见；
 * 2. 禁言表把对应技能的 modelInvocable 与 userInvocable 同时翻为 false，且只影响它自己；
 * 3. v7.3.0 遗留的分侧禁言表被彻底忽略；disabled 是唯一事实源；
 * 4. 运行中改开关后，loader/volatile-update 处理能让注册表丢弃缓存并在下一轮读到新目录。
 *
 * 用真实 Cordis 上下文与真实 SkillRegistry（复用 harness-common 的 freshRegistry），
 * 不自造桩：注册表的缓存行为正是第 4 段要钉住的东西，桩替身测不到。
 *
 * 覆盖边界：场景 1-8 是 handler/缓存级回归（场景 5/8 手动 emit 事件、settings 用内存桩），
 * 不宣称全链端到端；真实 app-boot/config-reload 与 settings 派发尚未在自动链覆盖，
 * 由隔离 Web 实例人工验收。场景 9 走官方 cordis-plugin-loader 的 create/update/await，
 * 验证真实 Loader 的 volatile 派发能让 SkillRegistry 快照刷新。
 */

import { resolveConfig } from '@deepseek-ai/cordis'
import { createVolatile, updateVolatile } from '@deepseek-ai/cosmokit'
import { check, freshRegistry, exitByFailed } from './lib/harness-common.mjs'
import superpowers, { EXPECTED_SKILL_COUNT } from '../lib/superpowers.js'

const state = { failed: 0 }
console.log('[check-switches] 开始技能开关端到端实测...')

/**
 * 装载本插件并返回解析后的配置。
 *
 * 传给 ctx.plugin 的必须是原始配置（普通对象）：schemastery 先按 schema 校验，
 * 才把标记了 volatile() 的字段包装成引用；直接塞引用会被当成 dict 去校验，
 * 报「expected boolean but got function」。插件 apply 收到的是解析后的形状，
 * 禁言字段在那里是带 get() 的 volatile 引用。
 *
 * resolved 用 ctx.registry.stash 取回同一份解析结果，供场景 4 就地换值，
 * 避免为了拿引用而改动被测代码。
 *
 * @param {object} raw - 原始配置；只传需要的字段，其余取 schema 默认
 * @param {'zh' | 'en'} [hostLocale] - 可选：装一个返回该界面语言偏好的 settings 桩；
 *   省略时上下文没有 settings 服务，与宿主未下发语言偏好等价
 * @returns {Promise<{ ctx: object, resolved: object }>}
 */
async function loadPlugin(raw, hostLocale) {
  const ctx = await freshRegistry()
  if (hostLocale) {
    ctx.provide('settings')
    ctx.settings = {
      describe: () => [{ ns: 'locale', value: { preference: hostLocale } }],
    }
  }
  const config = resolveConfig(
    { name: superpowers.name, inject: superpowers.inject, Config: superpowers.Config, apply: superpowers.apply },
    { providerName: 'superpowers', ...raw },
  )
  // 以对象插件形式装载本包 apply，注入已解析的配置；
  // 这样测试持有同一份引用，能在场景 4 里就地换值而不必改动被测代码。
  await ctx.plugin({ name: superpowers.name, inject: superpowers.inject, apply: superpowers.apply }, config)
  return { ctx, resolved: config }
}

// ---------------------------------------------------------------------------
// 场景 1：默认全开
// ---------------------------------------------------------------------------
{
  const { ctx } = await loadPlugin({})
  const snapshot = await ctx.skills.snapshot()
  check(state, '[默认全开] 技能总数', snapshot.skills.length, EXPECTED_SKILL_COUNT)
  check(
    state,
    '[默认全开] 全部模型可调用',
    snapshot.skills.every((skill) => skill.invocation.modelInvocable),
    true,
  )
  check(
    state,
    '[默认全开] 全部用户可调用',
    snapshot.skills.every((skill) => skill.invocation.userInvocable),
    true,
  )
  const loaded = await ctx.skills.get('brainstorming')
  check(state, '[默认全开] get() 返回的策略仍全开', loaded?.invocation.modelInvocable, true)
}

// ---------------------------------------------------------------------------
// 场景 2：新表禁言生效，两侧同时关闭且不误伤他人
// ---------------------------------------------------------------------------
{
  const { ctx } = await loadPlugin({ disabled: { brainstorming: true, 'writing-plans': true } })
  const snapshot = await ctx.skills.snapshot()
  const byName = new Map(snapshot.skills.map((skill) => [skill.name, skill]))

  check(state, '[禁言生效] brainstorming 两侧同时关闭', byName.get('brainstorming')?.invocation.modelInvocable === false && byName.get('brainstorming')?.invocation.userInvocable === false, true)
  check(state, '[禁言生效] writing-plans 两侧同时关闭', byName.get('writing-plans')?.invocation.modelInvocable === false && byName.get('writing-plans')?.invocation.userInvocable === false, true)

  const others = snapshot.skills.filter((skill) => skill.name !== 'brainstorming' && skill.name !== 'writing-plans')
  check(
    state,
    '[禁言生效] 其余 13 个技能完全不受影响',
    others.every((skill) => skill.invocation.modelInvocable && skill.invocation.userInvocable),
    true,
  )

  // 技能仍占注册表名额，只是不再对任何一侧可见
  check(state, '[禁言生效] 关闭的技能仍保留在注册表清单中', snapshot.skills.length, EXPECTED_SKILL_COUNT)

  // get() 路径同样套用，否则模型目录消失但 skill 工具调用仍会成功
  const loaded = await ctx.skills.get('brainstorming')
  check(
    state,
    '[禁言生效] get() 返回的策略与 list() 一致',
    loaded?.invocation.modelInvocable === false && loaded?.invocation.userInvocable === false,
    true,
  )
}

// ---------------------------------------------------------------------------
// 场景 3：绝不兼容旧版，外部传入 modelDisabled/userDisabled 时坚决忽略不予生效
// ---------------------------------------------------------------------------
{
  const { ctx } = await loadPlugin({ modelDisabled: { brainstorming: true }, userDisabled: { 'writing-plans': true } })
  const snapshot = await ctx.skills.snapshot()
  const byName = new Map(snapshot.skills.map((skill) => [skill.name, skill]))

  check(
    state,
    '[绝不兼容旧表] modelDisabled 中的 brainstorming 保持全开',
    byName.get('brainstorming')?.invocation.modelInvocable === true &&
      byName.get('brainstorming')?.invocation.userInvocable === true,
    true,
  )
  check(
    state,
    '[绝不兼容旧表] userDisabled 中的 writing-plans 保持全开',
    byName.get('writing-plans')?.invocation.modelInvocable === true &&
      byName.get('writing-plans')?.invocation.userInvocable === true,
    true,
  )
  check(
    state,
    '[绝不兼容旧表] 所有技能均保持默认开启状态',
    snapshot.skills.every((skill) => skill.invocation.modelInvocable && skill.invocation.userInvocable),
    true,
  )
}

// ---------------------------------------------------------------------------
// 场景 4：单一 disabled 字典为全系统唯一事实源
// ---------------------------------------------------------------------------
{
  const { ctx } = await loadPlugin({
    disabled: { brainstorming: true },
    modelDisabled: { 'writing-plans': true },
  })
  const snapshot = await ctx.skills.snapshot()
  const byName = new Map(snapshot.skills.map((skill) => [skill.name, skill]))

  check(
    state,
    '[单一真源] disabled 中的 brainstorming 两侧关闭',
    byName.get('brainstorming')?.invocation.modelInvocable === false &&
      byName.get('brainstorming')?.invocation.userInvocable === false,
    true,
  )
  check(
    state,
    '[单一真源] 仅存在于旧表的 writing-plans 保持全开',
    byName.get('writing-plans')?.invocation.modelInvocable === true &&
      byName.get('writing-plans')?.invocation.userInvocable === true,
    true,
  )
}

// ---------------------------------------------------------------------------
// 场景 5：运行中改开关 + 派发 volatile 事件后，目录立刻刷新
// ---------------------------------------------------------------------------
{
  const { ctx, resolved: config } = await loadPlugin({})

  const before = await ctx.skills.snapshot()
  check(
    state,
    '[热失效] 改前 writing-plans 模型侧可见',
    before.skills.find((skill) => skill.name === 'writing-plans')?.invocation.modelInvocable,
    true,
  )

  updateVolatile(config.disabled, createVolatile({ 'writing-plans': true }))
  // 真实事件名与真实 emit；插件侧的监听挂在 loader/volatile-update 上
  await ctx.emit('loader/volatile-update', [['disabled']])

  const after = await ctx.skills.snapshot()
  check(
    state,
    '[热失效] 改后 writing-plans 两侧关闭',
    after.skills.find((skill) => skill.name === 'writing-plans')?.invocation.modelInvocable === false &&
      after.skills.find((skill) => skill.name === 'writing-plans')?.invocation.userInvocable === false,
    true,
  )
  check(
    state,
    '[热失效] 改后技能总数不变',
    after.skills.length,
    EXPECTED_SKILL_COUNT,
  )
}

// ---------------------------------------------------------------------------
// 场景 6：语言偏好（language）驱动模型侧描述，不触碰开关 invocation。
//   没有 settings 服务（ctx.get('settings') 为 undefined）时对齐宿主
//   FALLBACK_LOCALE(en)：默认描述为英文前缀；language=en 显式锁定英文；
//   宿主 preference=zh 时跟随为中文；正文恒英文。
// ---------------------------------------------------------------------------
{
  const { ctx: defaultCtx } = await loadPlugin({})
  const defaultSkill = await defaultCtx.skills.get('brainstorming')
  check(
    state,
    '[语言偏好] 默认：描述为英文前缀（宿主缺省语言 FALLBACK_LOCALE=en）',
    typeof defaultSkill?.description === 'string' && defaultSkill.description.startsWith('Superpower Skill: '),
    true,
  )
  check(
    state,
    '[语言偏好] 默认：正文恒为英文（SKILL.md 正文）',
    !/[\u4e00-\u9fff]/.test(defaultSkill?.content ?? ''),
    true,
  )

  const { ctx: zhHostCtx } = await loadPlugin({}, 'zh')
  const zhHostSkill = await zhHostCtx.skills.get('brainstorming')
  check(
    state,
    '[语言偏好] 宿主 preference=zh：描述跟随为中文前缀',
    typeof zhHostSkill?.description === 'string' && zhHostSkill.description.startsWith('Superpower Skill：'),
    true,
  )
  check(
    state,
    '[语言偏好] 宿主 preference=zh：正文仍为英文',
    !/[一-鿿]/.test(zhHostSkill?.content ?? ''),
    true,
  )

  const { ctx: enCtx } = await loadPlugin({ language: 'en' })
  const enSkill = await enCtx.skills.get('brainstorming')
  check(
    state,
    '[语言偏好] language=en：描述切为英文前缀',
    typeof enSkill?.description === 'string' && enSkill.description.startsWith('Superpower Skill: '),
    true,
  )
  check(
    state,
    '[语言偏好] language=en：正文仍为英文',
    !/[\u4e00-\u9fff]/.test(enSkill?.content ?? ''),
    true,
  )
  check(
    state,
    '[语言偏好] 开关 invocation 不受影响',
    enSkill?.invocation.modelInvocable === true && enSkill?.invocation.userInvocable === true,
    true,
  )
  const enSnapshot = await enCtx.skills.snapshot()
  check(state, '[语言偏好] language=en：技能总数不变', enSnapshot.skills.length, EXPECTED_SKILL_COUNT)
  check(
    state,
    '[语言偏好] language=en：目录描述全部为英文前缀',
    enSnapshot.skills.every((skill) => skill.description.startsWith('Superpower Skill: ')),
    true,
  )
}

// ---------------------------------------------------------------------------
// 场景 7：language 字段缺失时 readSwitches 返回 undefined（跟随宿主语言的语义）
// ---------------------------------------------------------------------------
{
  const { readSwitches } = await import('../lib/superpowers.js')
  const out = readSwitches({})
  check(state, '[语言语义] 缺失返回 undefined（跟随宿主）', out.language, undefined)
  const outEn = readSwitches({ language: 'en' })
  check(state, '[语言语义] language=en 返回 en', outEn.language, 'en')
}

// ---------------------------------------------------------------------------
// 场景 8：宿主界面语言变更被实时跟随（app-boot/config-reload 事件驱动失效与重扫）
// ---------------------------------------------------------------------------
{
  const ctx = await freshRegistry()
  let currentLocale = 'en'
  ctx.provide('settings')
  ctx.settings = {
    // 与真实 SettingsForms.describe() 一致：返回 SettingsDescriptor[] 数组，
    // 而不是旧形状 { namespaces: [...] }。旧桩只覆盖 hostLanguageFrom 的兜底分支。
    describe: () => [{ ns: 'locale', value: { preference: currentLocale } }],
  }
  const config = resolveConfig(
    { name: superpowers.name, inject: superpowers.inject, Config: superpowers.Config, apply: superpowers.apply },
    { providerName: 'superpowers' },
  )
  await ctx.plugin({ name: superpowers.name, inject: superpowers.inject, apply: superpowers.apply }, config)

  // 1. 未配置 language 时，自动跟随当前宿主语言（en）
  const skillEn = await ctx.skills.get('brainstorming')
  check(
    state,
    '[宿主语言跟随] 初始跟随宿主 en：描述为英文前缀',
    typeof skillEn?.description === 'string' && skillEn.description.startsWith('Superpower Skill: '),
    true,
  )

  // 2. 宿主切换语言为 zh，并广播 app-boot/config-reload 事件
  currentLocale = 'zh'
  await ctx.emit('app-boot/config-reload')

  // 3. 验证目录已失效，新读取的技能描述自动切换为中文前缀
  const skillZh = await ctx.skills.get('brainstorming')
  check(
    state,
    '[宿主语言跟随] 宿主切 zh + 重载：描述实时刷新为中文前缀',
    typeof skillZh?.description === 'string' && skillZh.description.startsWith('Superpower Skill：'),
    true,
  )
}

// ---------------------------------------------------------------------------
// 场景 9：真实 Loader volatile 派发（官方 @deepseek-ai/cordis-plugin-loader 1.2.1）
//   真实 app-boot/config-reload 与 settings 派发仍未在自动链覆盖，留隔离 Web 实例验收。
// ---------------------------------------------------------------------------
{
  let loaderFailure = null
  try {
    const { Context } = await import('@deepseek-ai/cordis')
    const { SkillRegistry } = await import('@deepseek-ai/dsh-skill')
    const { default: Loader } = await import('@deepseek-ai/cordis-plugin-loader')
    const ctx = new Context()
    await ctx.plugin(SkillRegistry)
    await ctx.plugin(Loader, { baseUrl: import.meta.url })
    const id = await ctx.loader.create({
      name: '../lib/superpowers.js',
      config: { providerName: 'loader-switch-probe' },
    })
    await ctx.loader.await()
    try {
      const before = await ctx.skills.snapshot()
      const beforeSkills = before.skills ?? before
      const beforeWriting = beforeSkills.find((skill) => skill.name === 'writing-plans')
      check(state, '[真实 Loader 派发] 初始 15 个技能可见', beforeSkills.length, EXPECTED_SKILL_COUNT)
      check(
        state,
        '[真实 Loader 派发] writing-plans 初始两侧可用',
        !!beforeWriting && beforeWriting.invocation.modelInvocable === true && beforeWriting.invocation.userInvocable === true,
        true,
      )
      await ctx.loader.update(id, {
        config: { providerName: 'loader-switch-probe', disabled: { 'writing-plans': true } },
      })
      await ctx.loader.await()
      const after = await ctx.skills.snapshot()
      const afterSkills = after.skills ?? after
      const afterWriting = afterSkills.find((skill) => skill.name === 'writing-plans')
      check(state, '[真实 Loader 派发] update 后总数仍 15', afterSkills.length, EXPECTED_SKILL_COUNT)
      check(
        state,
        '[真实 Loader 派发] writing-plans 两侧同时关闭',
        !!afterWriting && afterWriting.invocation.modelInvocable === false && afterWriting.invocation.userInvocable === false,
        true,
      )
      const others = afterSkills.filter((skill) => skill.name !== 'writing-plans')
      check(
        state,
        '[真实 Loader 派发] 其余 14 个不受影响',
        others.every((skill) => skill.invocation.modelInvocable === true && skill.invocation.userInvocable === true),
        true,
      )
    } finally {
      try { await ctx.loader.remove(id) } catch {}
      try { await ctx.loader.await() } catch {}
    }
  } catch (err) {
    loaderFailure = err
  }
  check(
    state,
    '[真实 Loader 派发] 官方 cordis-plugin-loader 可加载并完成 create/update',
    loaderFailure === null,
    true,
  )
  if (loaderFailure !== null) {
    console.error('[check-switches] 真实 Loader 场景失败: ' + (loaderFailure?.message ?? String(loaderFailure)))
  }
}

exitByFailed('技能开关端到端实测', state)
