/**
 * @wenaixi/dsh-superpower — SwitchPanelModel 客户端控制器状态机纯 Node 单测
 *
 * 依托 Node 原生 node:test + node:assert/strict，通过 node:vm 纯内存沙箱提取控制器，
 * 零 DOM 依赖、零浏览器进程，50ms 内完成全量状态机边界契约覆盖。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import vm from 'node:vm'
import { join, resolve } from 'node:path'

/**
 * 通过 node:vm 内存沙箱隔离提取 client.js 内部导出的 SwitchPanelModel
 *
 * @param {string} [clientJsPath] 客户端源码路径
 * @param {object} [reactMock] 自定义 React 桩（驱动 SkillSwitchPanel 时需要 hooks）
 * @param {object} [primitivesMock] 自定义 ui-primitives 桩（渲染语言分段控件时需要）
 * @param {object} [sandbox] 额外注入 vm 上下文的全局对象（如假 document）；
 *   键 windowParent 特殊处理：作为 mockWindow.parent 挂上，用于模拟脚本隔离 iframe
 */
async function loadClientModel(clientJsPath = 'src/client.js', reactMock = null, primitivesMock = null, sandbox = {}) {
  let bundleSpec = null
  const { windowParent, ...globals } = sandbox
  const mockWindow = {
    __ModuleLoader__: {
      load: (spec) => { bundleSpec = spec },
    },
  }
  if (windowParent) mockWindow.parent = windowParent

  const code = await readFile(resolve(clientJsPath), 'utf8')
  vm.runInNewContext(code, {
    window: mockWindow,
    console,
    ...globals,
  })

  if (!bundleSpec || typeof bundleSpec.factory !== 'function') {
    throw new Error('未能在 client.js 中捕获有效的 ModuleLoader 工厂')
  }

  const mockRequire = (id) => {
    if (id === 'react') {
      return reactMock ?? { createElement: () => ({}), useState: (v) => [v, () => {}] }
    }
    if (id === '@deepseek-ai/dsh-client-ui-primitives') return primitivesMock ?? {}
    return {}
  }

  const exports = bundleSpec.factory(mockRequire)
  return {
    ...exports,
    allNames: [
      'brainstorming', 'diagnosing-superpowers', 'dispatching-parallel-agents',
      'executing-plans', 'finishing-a-development-branch', 'receiving-code-review',
      'requesting-code-review', 'subagent-driven-development', 'systematic-debugging',
      'test-driven-development', 'using-git-worktrees', 'using-superpowers',
      'verification-before-completion', 'writing-plans', 'writing-skills'
    ],
  }
}

/**
 * 最小 React 桩：只实现 SkillSwitchPanel 渲染路径用到的 hooks。
 * useRef 按 hook 顺序跨渲染复用（与 React 一致），并用 __reset 标记每次渲染的起点；
 * useEffect 只收集回调，由测试自己决定何时执行，便于模拟 StrictMode 的
 * mount -> cleanup -> mount 序列。
 * 边界：这是同步虚拟树桩，不渲染 DOM、不模拟 passive effect、焦点与计算样式；
 * 真实 React 19 DOM / getComputedStyle / checkVisibility 需隔离浏览器验收。
 */
function createFakeReact() {
  const refs = []
  const storeSlots = []
  let cursor = 0
  const react = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useRef: (initial) => {
      const index = cursor++
      if (!refs[index]) refs[index] = { current: initial }
      return refs[index]
    },
    useEffect: (fn) => { react.__effects.push(fn) },
    /* 忠实复现 useSyncExternalStore 的订阅协议：执行 subscribe(listener)，
       记录 listener 与退订函数。旧桩直接返回 getSnapshot()，从不订阅，
       于是组件把 subscribe 写成 () => () => {} 也照样全绿。
       真实 React 在 subscribe 身份变化时先执行上一次的 cleanup 再重新订阅：
       面板传的是内联箭头，每次渲染身份都变，不模拟这一步监听器会在模型里累积。 */
    useSyncExternalStore: (subscribe, getSnapshot) => {
      const slot = cursor++
      const previous = storeSlots[slot]
      if (previous) {
        previous()
        const at = react.__storeUnsubscribers.indexOf(previous)
        if (at !== -1) react.__storeUnsubscribers.splice(at, 1)
      }
      const listener = () => { react.__storeNotified += 1 }
      const unsubscribe = subscribe(listener)
      react.__storeSubscribed += 1
      react.__storeListeners.push(listener)
      const entry = () => {
        react.__storeUnsubscribed += 1
        if (typeof unsubscribe === 'function') unsubscribe()
      }
      storeSlots[slot] = entry
      react.__storeUnsubscribers.push(entry)
      react.__storeGetSnapshot = getSnapshot
      return getSnapshot()
    },
    __refs: refs,
    __effects: [],
    __storeListeners: [],
    __storeUnsubscribers: [],
    __storeNotified: 0,
    __storeSubscribed: 0,
    __storeUnsubscribed: 0,
    __storeGetSnapshot: null,
    __reset: () => { cursor = 0 },
  }
  return react
}

/** 深度收集虚拟树里的文本节点。 */
function collectText(node, out = []) {
  if (node === null || node === undefined || node === false) return out
  if (typeof node === 'string' || typeof node === 'number') {
    out.push(String(node))
    return out
  }
  if (typeof node !== 'object') return out
  for (const child of node.children ?? []) collectText(child, out)
  return out
}

/** 在虚拟树里按谓词查找第一个命中的元素（数组子节点展开，与 React 的子节点语义一致）。 */
function findElement(node, predicate) {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findElement(child, predicate)
      if (found) return found
    }
    return null
  }
  if (!node || typeof node !== 'object') return null
  if (predicate(node)) return node
  for (const child of node.children ?? []) {
    const found = findElement(child, predicate)
    if (found) return found
  }
  return null
}

/**
 * 最小 MockScope (ConfigForm 桩)
 */
function createMockConfigForm(initialValue = {}, options = {}) {
  let value = structuredClone(initialValue)
  let status = options.status ?? 'ready'
  let writable = options.writable ?? true
  let disposed = options.disposed ?? false
  const listeners = new Set()
  const historyOps = []

  return {
    get disposed() { return disposed },
    getSnapshot: () => ({
      status,
      writable,
      value: structuredClone(value),
      // 新契约的 ConfigFormSnapshot 必有 base/user 两层；该桩无继承层，用户层即合并值
      base: {},
      user: structuredClone(value),
    }),
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    mutate: async (ops) => {
      if (disposed) return false
      if (!writable) return false
      if (options.shouldReject) {
        throw new Error(options.rejectReason || 'EIO: write failed')
      }
      if (options.rejectAccept) return false
      // 可控闸门：让一次 mutate 停在飞状态，用于复现「写入未完成时又发起修复」的竞态。
      if (options.mutateGate) await options.mutateGate

      historyOps.push(structuredClone(ops))

      for (const op of ops) {
        if (op.op === 'set') {
          const [field, sub] = op.path
          if (sub) {
            value[field] = value[field] || {}
            value[field][sub] = op.value
          } else {
            value[field] = op.value
          }
        } else if (op.op === 'unset') {
          const [field, sub] = op.path
          if (sub) {
            if (value[field]) delete value[field][sub]
          } else {
            delete value[field]
          }
        }
      }

      listeners.forEach((fn) => fn())
      return true
    },
    __historyOps: historyOps,
    __setDisposed: (d) => { disposed = d },
  }
}

test('TC-01: 初始快照与状态映射', async () => {
  const { SwitchPanelModel, allNames } = await loadClientModel()
  const form = createMockConfigForm({})
  const model = new SwitchPanelModel(form, { allNames })

  const snap = model.getSnapshot()
  assert.equal(snap.status, 'ready')
  assert.equal(snap.writable, true)
  assert.equal(snap.langValue, 'auto')
  assert.equal(snap.langConfigured, false)
  assert.equal(snap.language, undefined)
  assert.deepEqual(Object.keys(snap.disabled), [])
  assert.deepEqual(Object.keys(snap.pending), [])
  assert.deepEqual(Object.keys(snap.failures), [])
  model.dispose()
})

test('TC-02: 单开关禁用与原子单操作 ops 构造', async () => {
  const { SwitchPanelModel, allNames } = await loadClientModel()
  const form = createMockConfigForm({})
  const model = new SwitchPanelModel(form, { allNames })

  const ok = await model.toggle('brainstorming', false)
  assert.equal(ok, true)

  assert.equal(form.__historyOps.length, 1)
  const ops = form.__historyOps[0]
  assert.equal(ops.length, 1, '纯净单操作：仅生成 1 个 set 操作')
  assert.deepEqual(ops[0], { op: 'set', path: ['disabled', 'brainstorming'], value: true })

  const snap = model.getSnapshot()
  assert.equal(snap.disabled['brainstorming'], true)
  model.dispose()
})

test('TC-03: 单开关启用与 unset 契约', async () => {
  const { SwitchPanelModel, allNames } = await loadClientModel()
  const form = createMockConfigForm({ disabled: { brainstorming: true } })
  const model = new SwitchPanelModel(form, { allNames })

  const ok = await model.toggle('brainstorming', true)
  assert.equal(ok, true)

  const ops = form.__historyOps[0]
  assert.equal(ops.length, 1, '纯净单操作：仅生成 1 个 unset 操作')
  assert.deepEqual(ops[0], { op: 'unset', path: ['disabled', 'brainstorming'] })
  const snap = model.getSnapshot()
  assert.equal(snap.disabled['brainstorming'], undefined)
  model.dispose()
})

test('TC-04: 绝不兼容旧版，配置中残留旧表时坚决不予读取和继承', async () => {
  const { SwitchPanelModel, allNames } = await loadClientModel()
  // 模拟配置中残留旧版历史字段 modelDisabled
  const form = createMockConfigForm({ modelDisabled: { 'writing-plans': true } })
  const model = new SwitchPanelModel(form, { allNames })

  // 严格断言：disabled 保持为空，旧表绝不生效
  assert.equal(model.getSnapshot().disabled['writing-plans'], undefined)
  assert.deepEqual(Object.keys(model.getSnapshot().disabled), [])

  // 用户操作单开关时，纯粹仅生成当前目标的 1 个操作，绝不继承或扩散旧表内容
  await model.toggle('brainstorming', false)

  const ops = form.__historyOps[0]
  assert.equal(ops.length, 1, '仅生成 1 条当前操作')
  assert.deepEqual(ops[0], { op: 'set', path: ['disabled', 'brainstorming'], value: true })

  const snap = model.getSnapshot()
  assert.equal(snap.disabled['brainstorming'], true)
  assert.equal(snap.disabled['writing-plans'], undefined)
  model.dispose()
})

test('TC-05: 批量操作原子批处理 (allOps 拍平，非 15 次并发)', async () => {
  const { SwitchPanelModel, allNames } = await loadClientModel()
  const form = createMockConfigForm({})
  const model = new SwitchPanelModel(form, { allNames })

  // 全部关闭
  await model.disableAll()
  assert.equal(form.__historyOps.length, 1, '必须仅发起 1 次原子 mutate 调用')
  const ops = form.__historyOps[0]
  assert.equal(ops.length, 15, '纯粹 15 个 set，零历史旧表污染')
  // 只数数量会漏掉「同一技能重复 15 次」「技能名拼错」这类回归：逐条核对路径与取值。
  assert.deepEqual(
    [...ops].sort((a, b) => a.path[1].localeCompare(b.path[1])),
    [...allNames].sort().map((name) => ({ op: 'set', path: ['disabled', name], value: true })),
    '批量关闭必须对每个技能恰好生成一条 set(disabled[name] = true)',
  )

  // 全部开启（此 fixture 没有 base 层禁用默认值，故全部是 unset）
  await model.enableAll()
  assert.equal(form.__historyOps.length, 2)
  const enableOps = form.__historyOps[1]
  assert.equal(enableOps.length, 15, '纯粹 15 个 unset，零历史旧表污染')
  assert.deepEqual(
    [...enableOps].sort((a, b) => a.path[1].localeCompare(b.path[1])),
    [...allNames].sort().map((name) => ({ op: 'unset', path: ['disabled', name] })),
    '批量开启必须对每个技能恰好生成一条 unset(disabled[name])',
  )
  assert.ok(enableOps.every((o) => !('value' in o)), 'unset 不得携带 value 字段')
  model.dispose()
})

test('TC-06: resetAll 仅重置禁言表，保持语言偏好绝对正交', async () => {
  const { SwitchPanelModel, allNames } = await loadClientModel()
  const form = createMockConfigForm({ language: 'en', disabled: { brainstorming: true } })
  const model = new SwitchPanelModel(form, { allNames })

  assert.equal(model.getSnapshot().language, 'en')

  await model.resetAll()
  const ops = form.__historyOps[0]
  // 断言所有的 ops 路径均不包含 language
  const hasLangOp = ops.some(o => o.path[0] === 'language')
  assert.equal(hasLangOp, false, 'resetAll 绝不能操作 language 字段')

  const snap = model.getSnapshot()
  assert.equal(snap.language, 'en', '重置开关后语言偏好依然保持英文')
  assert.deepEqual(Object.keys(snap.disabled), [], '禁言表已完全清空')
  model.dispose()
})

test('TC-07: 语言偏好三态控制与 unset 语义', async () => {
  const { SwitchPanelModel, allNames } = await loadClientModel()
  const form = createMockConfigForm({})
  const model = new SwitchPanelModel(form, { allNames })

  // 1. 显式设为 en
  await model.setLanguage('en')
  assert.deepEqual(form.__historyOps[0], [{ op: 'set', path: ['language'], value: 'en' }])
  assert.equal(model.getSnapshot().language, 'en')
  assert.equal(model.getSnapshot().langValue, 'en')

  // 2. 切回 auto，断言必须派发 unset 彻底删除字段
  await model.setLanguage('auto')
  assert.deepEqual(form.__historyOps[1], [{ op: 'unset', path: ['language'] }])
  assert.equal(model.getSnapshot().language, undefined)
  assert.equal(model.getSnapshot().langValue, 'auto')
  model.dispose()
})

test('TC-08: 错误捕获、disposed 拦截与堆栈输出', async () => {
  const { SwitchPanelModel, allNames } = await loadClientModel()
  const form = createMockConfigForm({}, { shouldReject: true, rejectReason: 'EACCES: permission denied' })
  const model = new SwitchPanelModel(form, { allNames, t: (k) => k })

  // 劫持 console.error 验证防静默失败契约
  let loggedError = null
  const originalError = console.error
  console.error = (...args) => {
    loggedError = args.join(' ')
  }

  try {
    const ok = await model.toggle('brainstorming', false)
    assert.equal(ok, false)
    assert.ok(loggedError && loggedError.includes('[dsh-superpower] form.mutate failed:'))
    assert.ok(loggedError.includes('EACCES'))

    const snap = model.getSnapshot()
    assert.ok(snap.failures['brainstorming'])
  } finally {
    console.error = originalError
    model.dispose()
  }

  // 测试 dispose 后前置拦截：守卫读模型自己的 disposed，而不是 scope 的私有字段
  const disposedForm = createMockConfigForm({})
  const disposedModel = new SwitchPanelModel(disposedForm, { allNames })
  disposedModel.dispose()
  const res = await disposedModel.enableAll()
  assert.equal(res, false)
  assert.equal(disposedForm.__historyOps.length, 0, 'disposed 后必须在调用 mutate 之前拦截')
})

test('TC-09: 搜索状态机流转与多语言可见条目派生', async () => {
  const { SwitchPanelModel, allNames } = await loadClientModel()
  const form = createMockConfigForm({})
  const model = new SwitchPanelModel(form, { allNames })

  // 1. 初始状态
  assert.equal(model.getSnapshot().keyword, '', '初始搜索关键字应为空')
  const initialSkills = model.getVisibleSkills('zh')
  assert.equal(initialSkills.length, 15, '初始应展示全量 15 个技能')
  assert.equal(initialSkills[0].displayText, initialSkills[0].description, '默认中文环境下展示中文描述')

  // 2. 响应式订阅通知
  let notified = false
  const unsubscribe = model.subscribe(() => { notified = true })
  model.setKeyword('brain')
  assert.equal(notified, true, 'setKeyword 必须触发订阅通知')
  assert.equal(model.getSnapshot().keyword, 'brain')
  unsubscribe()

  // 3. 中文关键词检索
  model.setKeyword('创意')
  const zhResults = model.getVisibleSkills('zh')
  assert.equal(zhResults.length, 1)
  assert.equal(zhResults[0].name, 'brainstorming')
  assert.ok(zhResults[0].displayText.includes('创意工作前必用'))

  // 4. 英文关键词大小写不敏感检索 + 宿主英文环境
  model.setKeyword('BRAIN')
  const enResults = model.getVisibleSkills('en')
  assert.equal(enResults.length, 1)
  assert.equal(enResults[0].name, 'brainstorming')
  assert.ok(enResults[0].displayText.includes('creative work'), '英文环境下展示英文描述')

  // 5. 无匹配项返回空列表
  model.setKeyword('nonexistent-keyword-404')
  assert.equal(model.getVisibleSkills('zh').length, 0, '无匹配结果时应返回空列表')

  // 6. 清空搜索恢复全量
  model.setKeyword('')
  assert.equal(model.getVisibleSkills('zh').length, 15, '清空搜索后恢复全量 15 个技能')

  model.dispose()
})
test('TC-10: getSnapshot 引用稳定性与 React useSyncExternalStore 缓存契约 (防界面卡死崩溃)', async () => {
  const { SwitchPanelModel, allNames } = await loadClientModel()
  const form = createMockConfigForm({ disabled: { brainstorming: true } })
  const model = new SwitchPanelModel(form, { allNames })

  // 1. 核心断言：连续两次读取快照必须引用恒等，防止 React 18 useSyncExternalStore 无限重渲染死循环
  const snap1 = model.getSnapshot()
  const snap2 = model.getSnapshot()
  assert.equal(snap1, snap2, '未发生任何配置变更时，getSnapshot 返回的引用必须严格恒等')
  assert.equal(snap1.disabled, snap2.disabled, '内部嵌套的 disabled 字典引用也必须保持稳定')

  // 2. 核心断言：updateScope 传入相同 scope 时绝不能触发 _notify 广播
  let notified = false
  const off = model.subscribe(() => { notified = true })
  model.updateScope(form)
  assert.equal(notified, false, 'updateScope 传入相同 form 时绝不能触发订阅广播，防止 render 期无限循环')
  off()

  // 3. 核心断言：当真正发生数据变动时，快照必须更新为新引用
  await model.toggle('brainstorming', true)
  const snap3 = model.getSnapshot()
  assert.notEqual(snap1, snap3, '数据发生真实变更后，快照必须更新为新引用')
  assert.equal(snap3.disabled['brainstorming'], undefined)

  model.dispose()
})

test('TC-11: dispose 后 subscribe 必须补回 scope 订阅并丢弃旧快照', async () => {
  const { SwitchPanelModel, allNames } = await loadClientModel()
  const form = createMockConfigForm({})
  const model = new SwitchPanelModel(form, { allNames })

  // 先读一次快照，让缓存里留下 dispose 前的旧值
  assert.equal(model.getSnapshot().disabled['brainstorming'], undefined)
  model.dispose()

  // dispose 期间 form 变化：没有订阅，model 不会收到
  await form.mutate([{ op: 'set', path: ['disabled', 'brainstorming'], value: true }])

  let notified = false
  model.subscribe(() => { notified = true })
  assert.equal(notified, false, 'subscribe 只补订阅，不得同步广播')

  // 不调用 updateScope：补订阅必须由 subscribe 自己完成（StrictMode 重挂载契约）
  await form.mutate([{ op: 'set', path: ['disabled', 'writing-plans'], value: true }])
  assert.equal(notified, true, 'subscribe 补回的订阅必须收到后续 form 变更')
  assert.equal(model.getSnapshot().disabled['brainstorming'], true, 'getSnapshot 不能命中 dispose 前的旧缓存')
  model.dispose()
})

test('TC-31: dispose 后重新 subscribe 必须复活实例，开关写盘不被拒绝', async () => {
  const { SwitchPanelModel, allNames } = await loadClientModel()
  const form = createMockConfigForm({})
  const model = new SwitchPanelModel(form, { allNames })

  // StrictMode 的 effect 重放：dispose 之后不重渲染，直接再次 subscribe。
  model.dispose()
  model.subscribe(() => {})

  const ok = await model.toggle('brainstorming', false)
  assert.equal(ok, true, '重新订阅后开关必须被接受')
  assert.equal(form.__historyOps.length, 1, '重新订阅后 mutate 必须真的被调用')
  model.dispose()
})

test('TC-30: 不可订阅 scope 上重复 updateScope 必须零通知（防渲染期自更新循环）', async () => {
  const { SwitchPanelModel, allNames } = await loadClientModel()
  // ConfigPageForm 的真实形状：只有 state 与 mutate，没有 subscribe / getSnapshot。
  const pageForm = { state: {}, mutate() {} }
  const model = new SwitchPanelModel(pageForm, { allNames })

  let notified = 0
  model.subscribe(() => { notified += 1 })

  model.updateScope(pageForm) // 第一轮渲染
  const afterFirst = notified
  model.updateScope(pageForm) // 第二轮渲染：旧守卫会在这里再次同步 _notify
  assert.equal(notified - afterFirst, 0, '同一不可订阅 scope 第二次 updateScope 必须零通知')

  const nextForm = { state: {}, mutate() {} }
  model.updateScope(nextForm)
  assert.equal(notified - afterFirst, 1, '真正换 scope 必须恰好通知一次')
  model.dispose()
})

test('TC-12: 面板只绑定注入的 actions.form，props.form 绝不能被当作控制器', async () => {
  const react = createFakeReact()
  const { SkillSwitchPanel } = await loadClientModel('src/client.js', react)
  assert.equal(typeof SkillSwitchPanel, 'function', 'client.js 未导出 SkillSwitchPanel')

  // 宿主 PluginConfigViewProps.form 的真实形状是 ConfigPageForm = { state, mutate }，
  // 没有 subscribe/getSnapshot，不是 ConfigForm。
  const pageForm = { state: {}, mutate() {} }
  SkillSwitchPanel({
    t: (k) => k,
    form: pageForm,
    useLocaleActive: (selector) => selector(undefined),
  })

  const model = react.__refs[0].current
  assert.notEqual(model.scope, pageForm, 'props.form 不是 ConfigForm，绝不能被绑定为 scope')
  assert.equal(model.scope, undefined, '没有 actions.form 时 scope 必须为空')

  const snap1 = model.getSnapshot()
  const snap2 = model.getSnapshot()
  assert.equal(snap1, snap2, '无 subscribe 的 scope 下 getSnapshot 也必须返回稳定缓存对象')
})

test('TC-13: dispose 后的守卫读模型自身状态，不依赖 scope 的私有 disposed 字段', async () => {
  const { SwitchPanelModel, allNames } = await loadClientModel()

  // 公开契约形状的 ConfigForm：只有 getSnapshot/subscribe/mutate，没有 disposed。
  let value = { disabled: { 'not-a-skill': true } }
  const ops = []
  const publicForm = {
    getSnapshot: () => ({ status: 'ready', writable: true, value: structuredClone(value), base: {}, user: structuredClone(value) }),
    subscribe: () => () => {},
    mutate: async (batch) => {
      ops.push(structuredClone(batch))
      return true
    },
  }

  const model = new SwitchPanelModel(publicForm, { allNames })
  model.dispose()

  assert.equal(await model.repairConfig(true), false, 'dispose 后 repairConfig 必须返回 false')
  assert.equal(await model.toggle('brainstorming', false), false, 'dispose 后提交必须返回 false')
  assert.equal(ops.length, 0, 'dispose 后绝不允许再调用 mutate 写盘')
})

test('TC-14: 客户端不得读取 ConfigFormSnapshot 上不存在的 mode 字段（死代码门禁）', async () => {
  const code = await readFile(resolve('src/client.js'), 'utf8')
  assert.equal(
    /snap\.mode/.test(code),
    false,
    'ConfigFormSnapshot 只有 status/value/base/user/revision/writable，snap.mode 守卫是死代码',
  )
})

test('TC-15: 语言切换后失败文案使用最新翻译器', async () => {
  const react = createFakeReact()
  const { SkillSwitchPanel } = await loadClientModel('src/client.js', react)
  const form = createMockConfigForm({}, { shouldReject: true, rejectReason: 'EIO: boom' })
  const zh = (k) => (k === 'writeFailed' ? '保存失败' : k)
  const en = (k) => (k === 'writeFailed' ? 'Save failed' : k)
  const props = { actions: { form }, useLocaleActive: (selector) => selector(undefined) }

  const originalError = console.error
  console.error = () => {}
  try {
    react.__reset()
    SkillSwitchPanel({ ...props, t: zh })
    const model = react.__refs[0].current
    await model.toggle('brainstorming', false)
    assert.ok(
      model.getSnapshot().failures['brainstorming'].startsWith('保存失败'),
      '初始失败文案应为中文: ' + model.getSnapshot().failures['brainstorming'],
    )

    // 语言切换：宿主用新的 t 重渲染同一个模型实例
    react.__reset()
    SkillSwitchPanel({ ...props, t: en })
    await model.toggle('brainstorming', false)
    assert.ok(
      model.getSnapshot().failures['brainstorming'].startsWith('Save failed'),
      '语言切换后失败文案必须使用新语言，实际: ' + model.getSnapshot().failures['brainstorming'],
    )
  } finally {
    console.error = originalError
  }
})

test('TC-16: StrictMode 双挂载零写盘，重挂载后修复与开关都能写盘', async () => {
  const react = createFakeReact()
  const { SkillSwitchPanel } = await loadClientModel('src/client.js', react)
  const form = createMockConfigForm({ disabled: { 'not-a-skill': true } })
  const props = { t: (k) => k, actions: { form }, useLocaleActive: (selector) => selector(undefined) }

  // StrictMode 的真实序列是 render -> effect -> cleanup -> effect 重放，不重渲染。
  // 不能用「再 render 一次」来模拟：第二次渲染会走 updateScope，它本来就会把
  // disposed 复位，恰好把「subscribe 后模型仍处于 disposed」这个缺陷掩盖掉。
  const tree = SkillSwitchPanel(props)
  const effect = react.__effects[0]
  const cleanup1 = effect()
  cleanup1()
  // useSyncExternalStore 的订阅同样被退订并重新订阅。
  const listener = react.__storeListeners[0]
  react.__storeUnsubscribers[0]()
  react.__refs[0].current.subscribe(listener)
  const cleanup2 = effect()

  assert.equal(form.__historyOps.length, 0, '挂载期间绝不能自动写盘')

  const repairButton = findElement(
    tree,
    (node) => Array.isArray(node.children) && node.children.includes('repair'),
  )
  assert.ok(repairButton, '损坏且可写时必须渲染「修复配置」按钮')
  await repairButton.props.onClick()
  assert.equal(form.__historyOps.length, 1, '点击按钮后必须恰好修复一次')

  // cleanup 已真实执行过（模型经历过 dispose），重挂载后点开关必须仍能写盘。
  const toggle = findElement(
    tree,
    (node) => node.props && typeof node.props.onChange === 'function' && 'checked' in node.props,
  )
  assert.ok(toggle, '必须渲染技能开关')
  toggle.props.onChange(false)
  await new Promise((tick) => setImmediate(tick))
  assert.equal(form.__historyOps.length, 2, 'StrictMode 重挂载后开关必须真的调用 mutate')

  cleanup2()
})

test('TC-17: status=loading 渲染中性占位，而不是「宿主未提供配置通道」', async () => {
  const react = createFakeReact()
  const { SkillSwitchPanel } = await loadClientModel('src/client.js', react)
  const form = createMockConfigForm({}, { status: 'loading' })
  react.__reset()
  const tree = SkillSwitchPanel({ t: (k) => k, actions: { form }, useLocaleActive: (sel) => sel(undefined) })
  const texts = collectText(tree)
  assert.equal(texts.includes('hostUnavailable'), false, 'loading 不得渲染宿主不可用文案: ' + texts.join('|'))
  assert.ok(texts.includes('loading'), 'loading 应渲染中性占位: ' + texts.join('|'))
})

test('TC-18: status=unavailable 仍渲染「宿主未提供配置通道」', async () => {
  const react = createFakeReact()
  const { SkillSwitchPanel } = await loadClientModel('src/client.js', react)
  const form = createMockConfigForm({}, { status: 'unavailable' })
  react.__reset()
  const tree = SkillSwitchPanel({ t: (k) => k, actions: { form }, useLocaleActive: (sel) => sel(undefined) })
  const texts = collectText(tree)
  assert.ok(texts.includes('hostUnavailable'), 'unavailable 必须渲染宿主不可用文案: ' + texts.join('|'))
})

/**
 * 分层 MockScope：复现真实 ConfigFormSnapshot 的 base/user 字段，并复现宿主
 * mutate 对 unset 的继承改写（settings 的 mutate：unset 路径在继承层有值时改发
 * set 继承值）。用普通对象深合并模拟宿主的层合并语义。
 * 仅作同步逻辑桩，非真实队列语义；并发/修复互斥用例使用 createQueuedLayeredConfigForm。
 */
function createLayeredConfigForm(base = {}, user = {}) {
  const baseLayer = structuredClone(base)
  let userLayer = structuredClone(user)
  const listeners = new Set()
  const historyOps = []

  const deepMerge = (under, over) => {
    if (!under || typeof under !== 'object' || Array.isArray(under)
      || !over || typeof over !== 'object' || Array.isArray(over)) {
      return structuredClone(over)
    }
    const out = structuredClone(under)
    for (const [key, value] of Object.entries(over)) out[key] = deepMerge(out[key], value)
    return out
  }
  const effective = () => deepMerge(baseLayer, userLayer)

  return {
    getSnapshot: () => ({
      status: 'ready',
      writable: true,
      value: effective(),
      base: structuredClone(baseLayer),
      user: structuredClone(userLayer),
      revision: 0,
    }),
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    mutate: async (ops) => {
      historyOps.push(structuredClone(ops))
      for (const op of ops) {
        let effectiveOp = op
        if (op.op === 'unset') {
          const inherited = op.path.reduce((node, key) => (node == null ? undefined : node[key]), baseLayer)
          if (inherited !== undefined) effectiveOp = { op: 'set', path: op.path, value: inherited }
        }
        const [field, sub] = effectiveOp.path
        if (effectiveOp.op === 'set') {
          if (sub === undefined) {
            userLayer[field] = structuredClone(effectiveOp.value)
          } else {
            if (!userLayer[field] || typeof userLayer[field] !== 'object') userLayer[field] = {}
            userLayer[field][sub] = structuredClone(effectiveOp.value)
          }
        } else if (sub === undefined) {
          delete userLayer[field]
        } else if (userLayer[field]) {
          delete userLayer[field][sub]
        }
      }
      listeners.forEach((fn) => fn())
      return true
    },
    __historyOps: historyOps,
  }
}

/**
 * 忠实复刻真实 ConfigFormController 的最小 FIFO + writeGeneration + mirror 刷新桩。
 * - mutate 通过队列串行执行（FIFO），不拒绝并发调用；每次调用递增 writeGeneration；
 * - options.gates[generation-1] 可挂起某批写入；options.failAt 可让指定批抛错；
 * - 写入落进用户层后按宿主语义做 unset 继承改写，并模拟 settings/document-updated
 *   让 mirror 重新装载当前已提交的用户层；mirror 快照对象在未刷新前保持引用稳定。
 * 仅供并发/修复互斥与脏语言回归测试使用。
 */
function createQueuedLayeredConfigForm(base = {}, user = {}, options = {}) {
  const baseLayer = structuredClone(base)
  let userLayer = structuredClone(user)
  const committed = structuredClone(user)
  const listeners = new Set()
  const historyOps = []
  const gates = options.gates ?? []
  const failAt = options.failAt ?? []
  let writeGeneration = 0
  let revision = 0
  let tail = Promise.resolve()
  let mirror = null

  const deepMerge = (under, over) => {
    if (!under || typeof under !== 'object' || Array.isArray(under)
      || !over || typeof over !== 'object' || Array.isArray(over)) {
      return structuredClone(over)
    }
    const out = structuredClone(under)
    for (const [key, value] of Object.entries(over)) out[key] = deepMerge(out[key], value)
    return out
  }

  const rebuildMirror = () => {
    mirror = {
      status: 'ready',
      writable: true,
      value: deepMerge(baseLayer, committed),
      base: structuredClone(baseLayer),
      user: structuredClone(committed),
      revision,
    }
    listeners.forEach((fn) => fn())
  }

  return {
    getSnapshot: () => {
      if (mirror === null) rebuildMirror()
      return mirror
    },
    getRevision: () => revision,
    __user: () => structuredClone(userLayer),
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    mutate: (ops) => {
      const generation = ++writeGeneration
      const batch = structuredClone(ops)
      historyOps.push(batch)
      const applyBatch = async () => {
        const gate = gates[generation - 1]
        if (gate) await gate
        if (failAt.includes(generation)) throw new Error('EIO: queued write failed')
        for (const op of batch) {
          let effectiveOp = op
          if (op.op === 'unset') {
            const inherited = op.path.reduce((node, key) => (node == null ? undefined : node[key]), baseLayer)
            if (inherited !== undefined) effectiveOp = { op: 'set', path: op.path, value: inherited }
          }
          const [field, sub] = effectiveOp.path
          if (effectiveOp.op === 'set') {
            if (sub === undefined) {
              userLayer[field] = structuredClone(effectiveOp.value)
            } else {
              if (!userLayer[field] || typeof userLayer[field] !== 'object') userLayer[field] = {}
              userLayer[field][sub] = structuredClone(effectiveOp.value)
            }
          } else if (sub === undefined) {
            delete userLayer[field]
          } else if (userLayer[field]) {
            delete userLayer[field][sub]
          }
        }
        // 模拟宿主写入成功后的文档提交与 settings/document-updated -> mirror.load()
        for (const key of Object.keys(committed)) delete committed[key]
        Object.assign(committed, structuredClone(userLayer))
        revision += 1
        rebuildMirror()
        return true
      }
      const result = tail.then(applyBatch, applyBatch)
      tail = result.then(() => undefined, () => undefined)
      return result
    },
    __historyOps: historyOps,
  }
}

test('createQueuedLayeredConfigForm 忠实 FIFO/generation：较早响应不覆盖 mirror，事件刷新后快照含前批写入结果', async () => {
  let releaseA
  let releaseB
  const gateA = new Promise((resolve) => { releaseA = resolve })
  const gateB = new Promise((resolve) => { releaseB = resolve })
  const form = createQueuedLayeredConfigForm({ language: 'zh' }, {}, { gates: [gateA, gateB] })
  const pA = form.mutate([{ op: 'set', path: ['language'], value: 'en' }])
  const pB = form.mutate([{ op: 'set', path: ['language'], value: 'zh' }])
  releaseA()
  await pA
  assert.equal(form.getSnapshot().user.language, 'en', '事件刷新后 mirror 含前批写入结果')
  assert.equal(form.getSnapshot().value.language, 'en')
  assert.equal(form.getRevision(), 1, '仅 A 完成时 revision 递增一次')
  const mirrorA = form.getSnapshot()
  assert.equal(mirrorA, form.getSnapshot(), '未刷新前快照引用保持稳定')
  releaseB()
  await pB
  assert.equal(form.getSnapshot().user.language, 'zh', '最终 mirror 含后批写入结果')
  assert.equal(form.getRevision(), 2)
  assert.deepEqual(form.__historyOps.map((ops) => ops[0].value), ['en', 'zh'], '写入严格 FIFO 排队')

  const inherited = createQueuedLayeredConfigForm({ language: 'zh' }, { language: 'en' })
  await inherited.mutate([{ op: 'unset', path: ['language'] }])
  assert.equal(inherited.getSnapshot().user.language, 'zh', 'unset 在继承层有值时改写为 set 继承值')
})

test('TC-19: 继承层禁用时启用开关改发 set false，开关不得弹回', async () => {
  const { SwitchPanelModel } = await loadClientModel()
  const form = createLayeredConfigForm({ disabled: { brainstorming: true } }, {})
  const model = new SwitchPanelModel(form)

  assert.equal(model.getSnapshot().disabled['brainstorming'], true, '前置：继承层使技能呈禁用态')

  const ok = await model.toggle('brainstorming', true)
  assert.equal(ok, true)
  assert.deepEqual(
    form.__historyOps[0],
    [{ op: 'set', path: ['disabled', 'brainstorming'], value: false }],
    '继承层禁用时必须发 set false；发 unset 会被宿主改写成 set 继承值 true',
  )

  const snap = model.getSnapshot()
  assert.equal(snap.disabled['brainstorming'], false, '显式 false 覆盖后必须视为启用')
  assert.notEqual(snap.disabled['brainstorming'], true)
  model.dispose()
})

test('TC-20: 用户层显式 false 是启用覆盖，不算损坏且修复不得清掉', async () => {
  const { SwitchPanelModel } = await loadClientModel()
  const form = createLayeredConfigForm(
    { disabled: { brainstorming: true } },
    { disabled: { brainstorming: false } },
  )
  const model = new SwitchPanelModel(form)

  assert.equal(model.getSnapshot().corrupted, false, '显式 false 不得被判为损坏')
  const ops = model.buildRepairOps()
  const forSkill = ops.filter((o) => o.path[0] === 'disabled' && o.path[1] === 'brainstorming')
  assert.equal(
    forSkill.some((o) => o.op === 'unset'),
    false,
    '修复必须保留启用覆盖，不得 unset（unset 会弹回继承层禁用值）',
  )
  assert.equal(forSkill.length, 1, '显式 false 必须原样回写一条操作')
  assert.equal(forSkill[0].op, 'set')
  assert.equal(forSkill[0].value, false, '显式 false 只允许原样回写 set false')
  model.dispose()
})

test('TC-20b: 修复按用户层原始值表达意图，非标假值不得在继承层禁用时翻成禁用', async () => {
  const { SwitchPanelModel } = await loadClientModel()
  /* 用户层 'false' 会被 extractCleanDisabled 丢弃，合并值里看不出它；
     若按合并值决定 unset，宿主又会把 unset 改写成 set 继承值 true，
     用户看到为开启的技能就被「修复配置」静默关掉。 */
  const form = createLayeredConfigForm(
    { disabled: { brainstorming: true } },
    { disabled: { brainstorming: 'false' } },
  )
  const model = new SwitchPanelModel(form)

  const before = model.getSnapshot()
  assert.equal(before.corrupted, true, '前置：非标假值属于损坏数据')
  assert.notEqual(before.disabled['brainstorming'], true, '前置：面板显示为开启')

  assert.equal(await model.repairConfig(true), true, '修复必须成功')
  const after = model.getSnapshot()
  assert.equal(after.disabled['brainstorming'], false, '修复后开关必须仍为开启')
  assert.notEqual(
    form.getSnapshot().user.disabled['brainstorming'],
    true,
    '用户层不得被宿主改写成继承的 true',
  )
  model.dispose()

  // 继承层没有禁用时，非标假值应 unset 回干净状态，而不是白写一个 false。
  const clean = createLayeredConfigForm({}, { disabled: { 'writing-plans': 'no' } })
  const cleanModel = new SwitchPanelModel(clean)
  const cleanOps = cleanModel.buildRepairOps()
  assert.equal(cleanOps.length, 1)
  assert.equal(cleanOps[0].op, 'unset')
  assert.deepEqual([...cleanOps[0].path], ['disabled', 'writing-plans'], '继承层未禁用时非标假值应 unset')
  cleanModel.dispose()

  // 其余无法识别的垃圾值仍一律 unset。
  const garbage = createLayeredConfigForm(
    { disabled: { brainstorming: true } },
    { disabled: { brainstorming: 'maybe' } },
  )
  const garbageModel = new SwitchPanelModel(garbage)
  const garbageOps = garbageModel.buildRepairOps()
  assert.equal(garbageOps.length, 1)
  assert.equal(garbageOps[0].op, 'unset')
  assert.deepEqual([...garbageOps[0].path], ['disabled', 'brainstorming'], '无法识别的垃圾值只能 unset')
  garbageModel.dispose()
})

test('TC-21: 继承层脏值标记为不可修复，用户层脏值才是可修复损坏', async () => {
  const { SwitchPanelModel } = await loadClientModel()

  const baseDirty = createLayeredConfigForm({ disabled: { 'unknown-skill': true } }, {})
  const model = new SwitchPanelModel(baseDirty)
  const snap = model.getSnapshot()
  assert.equal(snap.corrupted, false, '继承层脏值不应显示可修复横幅')
  assert.equal(snap.unfixable, true, '继承层脏值必须单独标记为不可修复')
  assert.equal(model.buildRepairOps().length, 0, '修复不得把继承层的值抄进用户层')
  model.dispose()

  const userDirty = createLayeredConfigForm({}, { disabled: { 'unknown-skill': true } })
  const model2 = new SwitchPanelModel(userDirty)
  const snap2 = model2.getSnapshot()
  assert.equal(snap2.corrupted, true, '用户层脏键是可修复损坏')
  assert.equal(snap2.unfixable, false)
  model2.dispose()
})

test('TC-22: 原型链键不是合法技能名，清洗为空且修复不产生 set', async () => {
  const { SwitchPanelModel } = await loadClientModel()
  const form = createMockConfigForm({ disabled: { toString: true, constructor: true } })
  const model = new SwitchPanelModel(form)

  const snap = model.getSnapshot()
  assert.deepEqual(Object.keys(snap.disabled), [], '原型链键必须被清洗掉')
  const ops = model.buildRepairOps()
  assert.equal(ops.some((o) => o.op === 'set'), false, '原型链键绝不能进入 set 修复')
  assert.ok(ops.some((o) => o.op === 'unset' && o.path[1] === 'toString'), '原型链键应被 unset 清除')
  model.dispose()
})

test('TC-29: 面板经 useSyncExternalStore 真实订阅模型，form 变更触发通知，卸载时退订', async () => {
  const react = createFakeReact()
  const { SkillSwitchPanel } = await loadClientModel('src/client.js', react)
  const form = createMockConfigForm({ disabled: { brainstorming: true } })
  const props = { t: (k) => k, actions: { form }, useLocaleActive: (selector) => selector(undefined) }

  react.__reset()
  SkillSwitchPanel(props)
  const model = react.__refs[0].current
  assert.equal(react.__storeListeners.length, 1, '渲染面板必须向模型注册一个 store 监听器')
  assert.equal(model.listeners.size, 1, '监听器必须真的进入模型的订阅集合')
  assert.equal(react.__storeGetSnapshot().disabled['brainstorming'], true)

  // form 变更 -> 模型的订阅回调 -> useSyncExternalStore 的 listener 被调用
  await form.mutate([{ op: 'unset', path: ['disabled', 'brainstorming'] }])
  assert.equal(react.__storeNotified, 1, 'form 变更后 store listener 必须被调用')

  // React 收到通知后重渲染：新快照必须反映变更
  react.__reset()
  SkillSwitchPanel(props)
  assert.equal(
    react.__storeGetSnapshot().disabled['brainstorming'],
    undefined,
    '重渲染必须读到新快照',
  )
  // 重渲染时 subscribe 是新的内联箭头，React 必须先退订旧订阅再订阅新的：
  // 模型里的监听器集合必须仍为 1，不能被每轮渲染累积。
  assert.equal(model.listeners.size, 1, '重渲染后旧订阅必须已退订，模型订阅集合仍为 1')

  // 卸载：React 会调用 hook 的退订函数，模型订阅集合必须清空
  for (const unsubscribe of react.__storeUnsubscribers) unsubscribe()
  assert.equal(
    react.__storeUnsubscribed,
    react.__storeSubscribed,
    '每个创建过的 store 订阅最终都必须退订',
  )
  assert.equal(model.listeners.size, 0, '退订后模型订阅集合必须清空')
})

test('TC-23: 修复失败必须写进 failures.repair 并渲染 role=alert 文案', async () => {
  const react = createFakeReact()
  const { SkillSwitchPanel, SwitchPanelModel } = await loadClientModel('src/client.js', react)
  const props = (form) => ({ t: (k) => k, actions: { form }, useLocaleActive: (selector) => selector(undefined) })
  const originalError = console.error
  console.error = () => {}
  try {
    // 1. mutate 抛错：失败可见
    const rejectForm = createMockConfigForm(
      { disabled: { 'unknown-skill': true } },
      { shouldReject: true, rejectReason: 'EIO: repair write failed' },
    )
    react.__reset()
    let tree = SkillSwitchPanel(props(rejectForm))
    const button = findElement(tree, (node) => Array.isArray(node.children) && node.children.includes('repair'))
    assert.ok(button, '损坏且可写时必须渲染修复按钮')
    assert.equal(await button.props.onClick(), false, 'mutate 抛错时 repairConfig 必须返回 false')

    const model = react.__refs[0].current
    assert.equal(model.getSnapshot().failures['repair'], 'repairFailed')
    react.__reset()
    tree = SkillSwitchPanel(props(rejectForm))
    assert.ok(collectText(tree).includes('repairFailed'), '面板必须渲染修复失败文案')

    // 2. mutate 返回 false：同样必须可见
    const refusedForm = createMockConfigForm(
      { disabled: { 'unknown-skill': true } },
      { rejectAccept: true },
    )
    const refusedModel = new SwitchPanelModel(refusedForm)
    assert.equal(await refusedModel.repairConfig(true), false)
    assert.equal(refusedModel.getSnapshot().failures['repair'], 'repairFailed')
    refusedModel.dispose()

    // 3. 修复成功：失败文案被清除
    const goodForm = createMockConfigForm({ disabled: { 'unknown-skill': true } })
    const goodModel = new SwitchPanelModel(goodForm)
    assert.equal(await goodModel.repairConfig(true), true)
    assert.equal(goodModel.getSnapshot().failures['repair'], undefined)
    goodModel.dispose()
  } finally {
    console.error = originalError
  }
})

test('TC-27: 在飞写入期间修复被拒绝，不得用过期的原始层撤销刚提交的开关', async () => {
  const { SwitchPanelModel } = await loadClientModel()
  /* 原始用户层里 brainstorming 是非标字符串 'false'：规范化后无值，修复会生成 unset。
     随后用户提交的是禁用（set true）：若修复批基于旧快照并排在它之后，就会把
     刚提交的 set(true) 撤销，磁盘配置与用户最后一次操作不一致。 */
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const form = createMockConfigForm({ disabled: { brainstorming: 'false' } }, { mutateGate: gate })
  const model = new SwitchPanelModel(form)
  assert.equal(model.getSnapshot().corrupted, true, '前置条件：配置处于损坏态')

  const toggling = model.toggle('brainstorming', false) // set(true) 被闸门挡在飞
  assert.equal(model.getSnapshot().pending['brainstorming'], true, '前置条件：写入确实在飞')

  const repairing = model.repairConfig(true)
  try {
    // 修复必须立刻被拒绝：若它排在在飞写入之后，点击瞬间的旧快照会把 set(true) 撤销。
    assert.equal(model.getSnapshot().failures['repair'], 'repairBusy', '必须给用户可见的等待提示')
  } finally {
    release()
  }
  assert.equal(await toggling, true)
  assert.equal(await repairing, false, '在飞写入期间修复必须被拒绝')
  assert.equal(form.__historyOps.length, 1, '修复不得追加第二批写入')
  assert.equal(form.getSnapshot().value.disabled['brainstorming'], true, '用户最后一次操作必须保留')
  model.dispose()
})

test('TC-28: resetAll 重置禁言表：继承层禁用时也只发 unset，不发 set false', async () => {
  const { SwitchPanelModel, allNames } = await loadClientModel()
  // base 层把 brainstorming 默认禁用；用户层再覆盖两条，并带一个语言偏好。
  const form = createLayeredConfigForm(
    { disabled: { brainstorming: true } },
    { disabled: { brainstorming: true, 'writing-plans': false }, language: 'en' },
  )
  const model = new SwitchPanelModel(form, { allNames })

  await model.resetAll()
  const ops = form.__historyOps[0]
  assert.equal(ops.length, 15, '重置必须对 15 个技能各发一条操作')
  assert.ok(ops.every((o) => o.op === 'unset'), '重置一律 unset，绝不能用 set false 冒充默认')
  assert.deepEqual(
    [...ops].sort((a, b) => a.path[1].localeCompare(b.path[1])),
    [...allNames].sort().map((name) => ({ op: 'unset', path: ['disabled', name] })),
    '每个技能恰好一条 unset(disabled[name])',
  )
  assert.equal(ops.some((o) => o.path[0] === 'language'), false, 'resetAll 绝不能操作 language 字段')

  const snap = model.getSnapshot()
  assert.equal(snap.disabled['brainstorming'], true, '继承层禁用的技能重置后回到部署默认（禁用）')
  assert.equal(snap.disabled['writing-plans'], undefined, '用户层的启用覆盖也被清掉')
  assert.equal(snap.language, 'en', '语言偏好保持正交')
  model.dispose()
})

test('TC-33: 语言覆盖判定只看用户层，继承层只在用户层未配置时作部署默认并锁定「跟随宿主」', async () => {
  const { SwitchPanelModel } = await loadClientModel()

  // 继承层有语言、用户层为空：本层并未配置，不能把继承值误报成用户覆盖。
  const form = createLayeredConfigForm({ language: 'zh' }, {})
  const model = new SwitchPanelModel(form)
  const snap = model.getSnapshot()
  assert.equal(snap.langValue, 'auto', '用户层未写 language 时必须显示「跟随宿主」')
  assert.equal(snap.langConfigured, false, '继承层语言不算本层覆盖')
  assert.equal(snap.langBase, 'zh', '继承层语言必须单独暴露为部署默认')
  assert.equal(snap.langAutoLocked, true, '继承层有语言时「跟随宿主」不可选：unset 会被宿主改写成继承值')
  assert.equal(snap.language, 'zh', '合并后的生效语言仍是继承层的 zh（技能描述按它取词）')
  model.dispose()

  // 用户层显式写了与继承层相同的值：契约是「存在即覆盖」，仍算已配置；
  // 本层已表态时不再从继承层推导部署默认或锁定状态。
  const pinned = createLayeredConfigForm({ language: 'zh' }, { language: 'zh' })
  const pinnedModel = new SwitchPanelModel(pinned)
  assert.equal(pinnedModel.getSnapshot().langConfigured, true, '字段存在即覆盖，哪怕值等于继承层')
  assert.equal(pinnedModel.getSnapshot().langValue, 'zh')
  assert.equal(pinnedModel.getSnapshot().langAutoLocked, false, '用户层已有该键时不再按继承层锁定')
  assert.equal(pinnedModel.getSnapshot().langBase, undefined, '用户层已有该键时不再展示部署默认')
  pinnedModel.dispose()

  // 用户层显式英文覆盖继承层中文：控件显示本层值，继承层不再参与展示。
  const overridden = createLayeredConfigForm({ language: 'zh' }, { language: 'en' })
  const overriddenModel = new SwitchPanelModel(overridden)
  assert.equal(overriddenModel.getSnapshot().langValue, 'en')
  assert.equal(overriddenModel.getSnapshot().langConfigured, true)
  assert.equal(overriddenModel.getSnapshot().langBase, undefined)
  overriddenModel.dispose()

  // 用户层显式 null：宿主合并时 null 整体替换继承值，实际生效是「跟随宿主」。
  // 此时不得再宣称部署默认，也不得锁定「跟随宿主」。
  const nulled = createLayeredConfigForm({ language: 'zh' }, { language: null })
  const nulledModel = new SwitchPanelModel(nulled)
  assert.equal(nulledModel.getSnapshot().langValue, 'auto', 'null 覆盖下必须显示「跟随宿主」')
  assert.equal(nulledModel.getSnapshot().langBase, undefined, 'null 覆盖下不得再宣称部署默认')
  assert.equal(nulledModel.getSnapshot().langAutoLocked, false, 'null 覆盖下自动不得被锁定')
  assert.equal(nulledModel.getSnapshot().langConfigured, true, 'null 也是用户层的显式覆盖')
  nulledModel.dispose()

  // 继承层没有语言：自动选项可用，不再锁定。
  const clean = createLayeredConfigForm({}, {})
  const cleanModel = new SwitchPanelModel(clean)
  assert.equal(cleanModel.getSnapshot().langAutoLocked, false)
  assert.equal(cleanModel.getSnapshot().langBase, undefined)
  assert.equal(cleanModel.getSnapshot().langValue, 'auto')
  assert.equal(cleanModel.getSnapshot().langConfigured, false)
  cleanModel.dispose()

  // 无分层形状的老快照继续按合并值推导，保持原有行为。
  const legacy = createMockConfigForm({ language: 'en' })
  const legacyModel = new SwitchPanelModel(legacy)
  assert.equal(legacyModel.getSnapshot().langValue, 'en')
  assert.equal(legacyModel.getSnapshot().langConfigured, true)
  legacyModel.dispose()
})

/** 深度收集虚拟树里的全部元素（含根），用于按 props 断言。
 *  函数组件按最小 React 语义就地展开，否则桩组件返回的子树永远不可见。 */
function collectElements(node, out = []) {
  if (!node || typeof node !== 'object') return out
  if (typeof node.type === 'function') return collectElements(node.type(node.props), out)
  out.push(node)
  for (const child of node.children ?? []) collectElements(child, out)
  return out
}

/**
 * 忠实复现宿主 SegmentedControl 的 tab DOM 形状
 * （ui-primitives/src/client/SegmentedControl.tsx）：每个 tab 的 id 是
 * <id>-<value>，aria-controls 指向 <id>-<value>-panel；面板由使用方渲染。
 * disabled / title 也按原语语义逐项透传（原语：disabled={整体禁用 || option.disabled}），
 * tabIndex 是 roving tabindex（原语：active ? 0 : -1，disabled 的 tab 仍带 0 但不可聚焦）。
 */
function createSegmentedControlMock() {
  return function SegmentedControl(props) {
    return {
      type: 'div',
      props: { role: 'tablist', 'aria-label': props.label, onChange: props.onChange },
      children: props.options.map((option) => ({
        type: 'button',
        props: {
          id: props.id + '-' + option.value,
          role: 'tab',
          'aria-selected': option.value === props.value,
          'aria-controls': props.id + '-' + option.value + '-panel',
          tabIndex: option.value === props.value ? 0 : -1,
          disabled: props.disabled === true || option.disabled === true,
          title: option.title,
        },
        children: [option.label],
      })),
    }
  }
}

test('TC-24: 语言分段控件的每个 tab 必须指向真实存在的 tabpanel（aria 双向引用）', async () => {
  const react = createFakeReact()
  const primitives = { SegmentedControl: createSegmentedControlMock() }
  const { SkillSwitchPanel } = await loadClientModel('src/client.js', react, primitives)

  // 三态各验一次：未配置（auto）、显式 zh、显式 en
  for (const [value, expected] of [[{}, 'auto'], [{ language: 'zh' }, 'zh'], [{ language: 'en' }, 'en']]) {
    const form = createMockConfigForm(value)
    react.__reset()
    const tree = SkillSwitchPanel({
      t: (k) => k,
      actions: { form },
      useLocaleActive: (selector) => selector(undefined),
    })
    const elements = collectElements(tree)
    const tabs = elements.filter((el) => el.props?.role === 'tab')
    assert.equal(tabs.length, 3, '三个语言 tab 必须全部渲染')

    // 每个 tab 的 aria-controls 都必须解析到真实元素，且该元素反向指回 tab。
    for (const tab of tabs) {
      const panel = elements.find((el) => el.props?.id === tab.props['aria-controls'])
      assert.ok(panel, 'tab ' + tab.props.id + ' 的 aria-controls 必须指向存在的元素')
      assert.equal(panel.props.role, 'tabpanel', '被指向的元素必须是 tabpanel')
      assert.equal(panel.props['aria-labelledby'], tab.props.id, '面板必须用 aria-labelledby 指回该 tab')
    }

    const selectedTab = tabs.find((el) => el.props['aria-selected'] === true)
    assert.equal(selectedTab.props.id, 'spSwLang-' + expected, '当前选中 tab 的 id 必须按选中值拼接')

    // 未选中的面板 hidden，同一时刻只有一个可见面板，且正是选中 tab 指向的那个。
    const visiblePanels = elements.filter((el) => el.props?.role === 'tabpanel' && el.props.hidden !== true)
    assert.equal(visiblePanels.length, 1, '同一时刻必须恰好一个可见 tabpanel')
    assert.equal(visiblePanels[0].props.id, selectedTab.props['aria-controls'], '可见面板必须是选中 tab 指向的那个')
  }
})

test('TC-34: 继承层语言存在时自动段可聚焦但不可写入，并说明原因、展示部署默认', async () => {
  const react = createFakeReact()
  const primitives = { SegmentedControl: createSegmentedControlMock() }
  const { SkillSwitchPanel } = await loadClientModel('src/client.js', react, primitives)
  const form = createLayeredConfigForm({ language: 'zh' }, {})

  react.__reset()
  const tree = SkillSwitchPanel({
    t: (k) => k,
    actions: { form },
    useLocaleActive: (selector) => selector(undefined),
  })
  const elements = collectElements(tree)
  const autoTab = elements.find((el) => el.props?.id === 'spSwLang-auto')
  assert.ok(autoTab, '自动 tab 必须常驻渲染')
  assert.equal(autoTab.props.disabled, false,
    '自动 tab 必须可聚焦：锁定原因已有提示，禁用会让整个 tablist 无法键盘进入')
  assert.equal(autoTab.props.title, 'langAutoLockedHint', '锁定必须带原因提示')
  assert.equal(autoTab.props['aria-selected'], true, '用户层未覆盖时仍选中「跟随宿主」')
  // roving tabindex：选中的 tab 带 tabIndex 0。它若同时 disabled，整个 tablist 就
  // 没有可聚焦的入口，键盘用户连方向键都按不了。
  assert.equal(autoTab.props.tabIndex, 0, '选中的自动 tab 必须携带 roving tabindex 入口')
  const tabs = elements.filter((el) => el.props?.role === 'tab')
  assert.equal(
    tabs.filter((el) => el.props.tabIndex === 0 && el.props.disabled !== true).length,
    1,
    'tablist 必须至少有一个可聚焦的 tab',
  )

  const zhTab = elements.find((el) => el.props?.id === 'spSwLang-zh')
  assert.equal(zhTab.props.disabled, false, '显式语言选项不受影响')

  // 可聚焦只是第一步：真正点「自动」时必须被守卫拦下，不得写盘。
  const tablist = elements.find((el) => el.props?.role === 'tablist')
  tablist.props.onChange('auto')
  await new Promise((tick) => setImmediate(tick))
  assert.equal(form.__historyOps.length, 0, '锁定状态下点「跟随宿主」不得写配置')
  // 正对照：同一入口切到显式语言必须照常写入。
  tablist.props.onChange('zh')
  await new Promise((tick) => setImmediate(tick))
  assert.equal(form.__historyOps.length, 1, '显式语言切换必须照常写入')
  assert.deepEqual(form.__historyOps[0], [{ op: 'set', path: ['language'], value: 'zh' }])

  const texts = collectText(tree)
  assert.ok(texts.includes('langDeployDefault'), '继承层语言必须以部署默认单独展示')
  assert.ok(texts.includes('langAutoLockedHint'), '选中自动时必须说明锁定原因')
  assert.ok(!texts.includes('langUnsetHint'), '继承层有语言时不得再声称「未配置、跟随宿主」')
})

test('TC-35: 批量按钮提示各司其职，恢复默认不再承诺全部开启', async () => {
  const react = createFakeReact()
  const primitives = { SegmentedControl: createSegmentedControlMock() }
  const { SkillSwitchPanel } = await loadClientModel('src/client.js', react, primitives)
  const form = createLayeredConfigForm({ disabled: { brainstorming: true } }, {})

  react.__reset()
  const tree = SkillSwitchPanel({
    t: (k) => k,
    actions: { form },
    useLocaleActive: (selector) => selector(undefined),
  })
  const elements = collectElements(tree)
  const buttonByText = (text) => elements.find(
    (el) => Array.isArray(el.children) && el.children.includes(text) && el.props && el.props.onClick,
  )
  const enableAllBtn = buttonByText('enableAll')
  const resetBtn = buttonByText('resetAll')
  assert.ok(enableAllBtn && resetBtn, '两个批量按钮都必须渲染')
  assert.equal(enableAllBtn.props.title, 'enableAllHint', '全部开启必须用自己的提示，不得复用恢复默认')
  assert.equal(resetBtn.props.title, 'resetHint', '恢复默认继续使用 resetHint')
  assert.notEqual(enableAllBtn.props.title, resetBtn.props.title, '两个按钮的语义不同，提示不得相同')

  // 继承层禁用时「恢复默认」只会回到继承层，技能仍是禁用：提示不能承诺全部开启。
  const model = react.__refs[0].current
  await resetBtn.props.onClick()
  assert.equal(model.getSnapshot().disabled['brainstorming'], true, '恢复默认后回到继承层默认（禁用）')
})

test('TC-37: 批量写入在飞时三个批量按钮全部禁用，不会并发第二批', async () => {
  const react = createFakeReact()
  const primitives = { SegmentedControl: createSegmentedControlMock() }
  const { SkillSwitchPanel } = await loadClientModel('src/client.js', react, primitives)
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const form = createMockConfigForm({}, { mutateGate: gate })
  const props = { t: (k) => k, actions: { form }, useLocaleActive: (sel) => sel(undefined) }

  const render = () => {
    react.__reset()
    return collectElements(SkillSwitchPanel(props))
  }
  const buttonByText = (elements, text) => elements.find(
    (el) => Array.isArray(el.children) && el.children.includes(text) && el.props && el.props.onClick,
  )

  let elements = render()
  const first = buttonByText(elements, 'enableAll')
  assert.equal(first.props.disabled, false, '前置：空闲时批量按钮可用')
  const flight = first.props.onClick()
  assert.equal(Object.keys(react.__refs[0].current.getSnapshot().pending).length, 15,
    '前置：15 个技能的写入确实在飞')

  elements = render()
  for (const text of ['enableAll', 'disableAll', 'resetAll']) {
    const button = buttonByText(elements, text)
    assert.equal(button.props.disabled, true, text + ' 在写入进行中必须禁用')
    // 忠实模拟浏览器：disabled 的按钮不会派发 click。
    if (!button.props.disabled) button.props.onClick()
  }
  release()
  await flight
  // onClick 不透传 promise，按 pending 收敛等待写入真正结束。
  const pendingCount = () => Object.keys(react.__refs[0].current.getSnapshot().pending).length
  for (let i = 0; i < 50 && pendingCount() > 0; i++) await new Promise((tick) => setImmediate(tick))
  assert.equal(form.__historyOps.length, 1, '在飞期间不得产生第二批 ops')
  assert.equal(pendingCount(), 0, '写入结束后 pending 必须清空')
})

test('TC-25: [合成防御性] 用户层整体非对象时修复必须报失败（真实 Host 经 Schema/ACTIVE 过滤不可达）', async () => {
  const { SwitchPanelModel } = await loadClientModel()

  // 合成防御性用例：真实 resolveConfig 会拒绝 []/'oops'/42，projectForm 把 [] 投影为 {}，
  // Host describe() 先按 FiberState.ACTIVE 过滤，非对象用户层不会送到面板。
  // 此处只验证模型层面对任意脏形状仍返回可读失败，而非证明真实用户可达。
  const form = createLayeredConfigForm({}, [])
  const model = new SwitchPanelModel(form)
  assert.equal(model.getSnapshot().corrupted, true, '前置：非对象用户层必须被判为损坏')
  assert.equal(model.buildRepairOps().length, 0, '前置：非对象用户层生成不出 op')

  assert.equal(await model.repairConfig(true), false, '损坏仍在时修复不得返回成功')
  assert.equal(model.getSnapshot().failures['repair'], 'repairFailed', '必须给用户可见的失败文案')
  assert.equal(form.__historyOps.length, 0, '没有可写 op 时不得调用 mutate')
  model.dispose()

  // 正对照：干净用户层、同样零 op，修复仍应算成功且不产生失败文案。
  const cleanForm = createLayeredConfigForm({}, {})
  const cleanModel = new SwitchPanelModel(cleanForm)
  assert.equal(cleanModel.getSnapshot().corrupted, false)
  assert.equal(await cleanModel.repairConfig(true), true)
  assert.equal(cleanModel.getSnapshot().failures['repair'], undefined)
  cleanModel.dispose()
})

test('真实插件 Config 契约：非对象整层被拒（[]/\'oops\'/42），字段级脏值仍通过校验进入修复路径', async () => {
  const { default: plugin } = await import('../lib/superpowers.js')
  const { resolveConfig } = await import('@deepseek-ai/cordis')
  for (const bad of [[], 'oops', 42]) {
    assert.throws(() => resolveConfig(plugin, bad), undefined, '非 plain object 整层必须被真实 Schema 拒绝')
  }
  const clean = resolveConfig(plugin, {})
  assert.equal(clean.providerName, 'superpowers')
  // volatile 字段经 resolveConfig 后是带 get() 的包装对象，不再是裸字典；真实 Host 由 Extractor 解包。
  assert.equal(typeof clean.disabled, 'object')
  assert.ok(clean.disabled !== null)
  for (const dirty of [
    { disabled: { 'unknown-skill': true } },
    { disabled: { brainstorming: 'false' } },
    { disabled: 'oops' },
    { disabled: [] },
    { language: 'fr' },
  ]) {
    const cfg = resolveConfig(plugin, dirty)
    assert.equal(typeof cfg, 'object')
  }
})

test('TC-39: 重叠批量写入只由最后结束的操作释放共享 pending，修复不得撤销最后一次开启', async () => {
  const { SwitchPanelModel, allNames } = await loadClientModel()
  let releaseA
  let releaseB
  const gateA = new Promise((resolve) => { releaseA = resolve })
  const gateB = new Promise((resolve) => { releaseB = resolve })
  const form = createQueuedLayeredConfigForm({}, { language: 'zh' }, { gates: [gateA, gateB] })
  const model = new SwitchPanelModel(form, { allNames })

  const pA = model.disableAll()
  const pB = model.enableAll()
  assert.equal(Object.keys(model.getSnapshot().pending).length, 15, 'A、B 两批共享 15 个 pending 键')
  releaseA()
  await pA
  assert.equal(Object.keys(model.getSnapshot().pending).length, 15, 'A 完成后 B 仍持有 15 个同名 pending')
  assert.equal(model.getSnapshot().disabled['brainstorming'], true, 'A 的镜像刷新已生效：先全关')

  assert.equal(await model.repairConfig(true), false, 'B 在飞期间修复必须被拒绝')
  assert.equal(model.getSnapshot().failures['repair'], 'repairBusy')
  assert.equal(form.__historyOps.length, 2, '只有 A/B 两批写入，修复不得追加 mutate')

  releaseB()
  await pB
  await new Promise((tick) => setImmediate(tick))
  const snap = model.getSnapshot()
  assert.deepEqual(Object.keys(snap.pending), [], 'B 完成后 pending 清空')
  assert.equal(snap.failures['repair'], undefined, 'busy 提示自动清除')
  assert.notEqual(snap.disabled['brainstorming'], true, '最终保留用户最后一次开启')
  assert.equal(form.getSnapshot().user.disabled?.['brainstorming'] ?? false, false, '用户层最终无禁用项')
  assert.equal(Object.values(form.getSnapshot().user.disabled ?? {}).some((v) => v === true), false, '用户层最终全部开启')
  model.dispose()
})

test('TC-40: 修复在飞时快照暴露 repairing，修复/行/批量/语言控件全部禁用，二次调用有可见反馈', async () => {
  const react = createFakeReact()
  const primitives = { SegmentedControl: createSegmentedControlMock() }
  const { SkillSwitchPanel } = await loadClientModel('src/client.js', react, primitives)
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const form = createQueuedLayeredConfigForm(
    {},
    { disabled: { 'unknown-skill': true } },
    { gates: [gate] },
  )
  const props = { t: (k) => k, actions: { form }, useLocaleActive: (sel) => sel(undefined) }
  const flattenElements = (node, out = []) => {
    if (Array.isArray(node)) {
      for (const child of node) flattenElements(child, out)
      return out
    }
    if (!node || typeof node !== 'object') return out
    if (typeof node.type === 'function') return flattenElements(node.type(node.props), out)
    out.push(node)
    for (const child of node.children ?? []) flattenElements(child, out)
    return out
  }
  const render = () => {
    react.__reset()
    return flattenElements(SkillSwitchPanel(props))
  }
  const repairButton = (elements) => elements.find(
    (el) => Array.isArray(el.children) && el.children.includes('repair') && el.props && el.props.onClick,
  )
  const batchButton = (elements, label) => elements.find(
    (el) => Array.isArray(el.children) && el.children.includes(label) && el.props && el.props.onClick,
  )

  let elements = render()
  const first = repairButton(elements)
  assert.ok(first, '损坏配置应渲染修复按钮')
  assert.equal(first.props.disabled, false, '空闲时修复按钮可用')
  const flight = first.props.onClick()
  await new Promise((tick) => setImmediate(tick))
  const model = react.__refs[0].current
  const snap = model.getSnapshot()
  assert.equal(snap.repairing, true, '修复在飞快照必须暴露 repairing=true')
  assert.deepEqual(Object.keys(snap.pending), [], '修复批不占用技能 pending')

  elements = render()
  const busyRepair = repairButton(elements)
  assert.equal(busyRepair.props.disabled, true, '修复在飞时修复按钮必须禁用')
  const switches = elements.filter(
    (el) => el.props && typeof el.props.onChange === 'function' && 'checked' in el.props,
  )
  assert.equal(switches.length, 15, '15 个行开关都应渲染')
  assert.ok(switches.every((el) => el.props.disabled === true), '修复在飞时行开关全部禁用')
  for (const label of ['enableAll', 'disableAll', 'resetAll']) {
    const btn = batchButton(elements, label)
    assert.ok(btn, label + ' 应渲染')
    assert.equal(btn.props.disabled, true, '修复在飞时批量按钮必须禁用: ' + label)
  }
  const langTabs = elements.filter((el) => el.props?.role === 'tab')
  assert.equal(langTabs.length, 3, '语言 SegmentedControl 的三段应渲染')
  assert.ok(langTabs.every((el) => el.props.disabled === true), '修复在飞时语言控件必须禁用')

  assert.equal(await model.repairConfig(true), false, '重复调用修复必须被拒绝')
  assert.equal(model.getSnapshot().failures['repair'], 'repairBusy', '重复调用必须给可见反馈')
  assert.equal(await model.toggle('brainstorming', false), false, '修复在飞时普通写入必须被拒绝')
  assert.equal(form.__historyOps.length, 1, 'toggle 被拒不得新增 mutate')

  release()
  assert.equal(await flight, true)
  await new Promise((tick) => setImmediate(tick))
  const after = model.getSnapshot()
  assert.equal(after.repairing, false, '修复结束后 repairing 复位')
  assert.equal(after.failures['repair'], undefined, '成功结束后无失败文案')
  elements = render()
  assert.equal(repairButton(elements), undefined, '修复成功后损坏态消失，修复按钮不再渲染')
  assert.equal(model.getSnapshot().writable, true)
  model.dispose()
})

test('TC-41: 在飞写入期间点修复得到 busy 提示，保存完成、pending 清空后提示自动清除且不误清 repairFailed', async () => {
  const { SwitchPanelModel } = await loadClientModel()
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const form = createQueuedLayeredConfigForm(
    {},
    { disabled: { brainstorming: 'false' } },
    { gates: [gate] },
  )
  const model = new SwitchPanelModel(form)
  const saving = model.toggle('brainstorming', false)
  assert.equal(model.getSnapshot().pending['brainstorming'], true, '保存确实在飞')
  assert.equal(await model.repairConfig(true), false, '在飞写入期间修复被拒')
  assert.equal(model.getSnapshot().failures['repair'], 'repairBusy')
  release()
  assert.equal(await saving, true)
  await new Promise((tick) => setImmediate(tick))
  assert.deepEqual(Object.keys(model.getSnapshot().pending), [])
  assert.equal(model.getSnapshot().failures['repair'], undefined, '瞬态 repairBusy 随保存完成自动清除')
  model.dispose()

  // 真正的 repairFailed 不得被 pending 清空误清。
  let releaseSecond
  const secondGate = new Promise((resolve) => { releaseSecond = resolve })
  const failing = createQueuedLayeredConfigForm(
    {},
    { disabled: { 'unknown-skill': true } },
    { gates: [undefined, secondGate], failAt: [1] },
  )
  const failModel = new SwitchPanelModel(failing)
  assert.equal(await failModel.repairConfig(true), false)
  assert.equal(failModel.getSnapshot().failures['repair'], 'repairFailed')
  const toggling = failModel.toggle('brainstorming', false)
  assert.equal(failModel.getSnapshot().pending['brainstorming'], true)
  releaseSecond()
  assert.equal(await toggling, true)
  await new Promise((tick) => setImmediate(tick))
  assert.deepEqual(Object.keys(failModel.getSnapshot().pending), [])
  assert.equal(failModel.getSnapshot().failures['repair'], 'repairFailed', 'pending 清空不得清除真实修复失败')
  failModel.dispose()
})

test('TC-42: 继承层脏语言不锁定自动、不宣称部署默认已设置，显示继承层损坏提示', async () => {
  const react = createFakeReact()
  const primitives = { SegmentedControl: createSegmentedControlMock() }
  const { SkillSwitchPanel, SwitchPanelModel } = await loadClientModel('src/client.js', react, primitives)
  for (const bad of ['fr', 'auto']) {
    const form = createLayeredConfigForm({ language: bad }, {})
    const model = new SwitchPanelModel(form)
    const snap = model.getSnapshot()
    assert.equal(snap.langBase, undefined, bad + ' 不是有效继承语言')
    assert.equal(snap.langAutoLocked, false, bad + ' 不得锁定自动')
    assert.equal(snap.unfixable, true, bad + ' 应标记继承层损坏')
    assert.equal(snap.langValue, 'auto')
    assert.equal(snap.langConfigured, false)
    react.__reset()
    const tree = SkillSwitchPanel({
      t: (k) => k,
      actions: { form },
      useLocaleActive: (selector) => selector(undefined),
    })
    const texts = collectText(tree)
    assert.equal(texts.includes('langAutoLockedHint'), false, bad + ' 不得宣称部署默认已设置技能语言')
    assert.equal(texts.includes('repairBlocked'), true, bad + ' 必须显示继承层损坏提示')
    assert.equal(texts.includes('langDeployDefault'), false, bad + ' 不得展示部署默认')
    const autoTab = collectElements(tree).find((el) => el.props?.id === 'spSwLang-auto')
    assert.equal(autoTab.props.title, undefined, bad + ' 自动段不得挂锁定原因 title')
    model.dispose()
  }

  // 回归：有效继承语言 zh 仍锁定自动并展示部署默认。
  const zhForm = createLayeredConfigForm({ language: 'zh' }, {})
  const zhModel = new SwitchPanelModel(zhForm)
  assert.equal(zhModel.getSnapshot().langAutoLocked, true)
  assert.equal(zhModel.getSnapshot().langBase, 'zh')
  react.__reset()
  const zhTree = SkillSwitchPanel({
    t: (k) => k,
    actions: { form: zhForm },
    useLocaleActive: (selector) => selector(undefined),
  })
  const zhTexts = collectText(zhTree)
  assert.ok(zhTexts.includes('langAutoLockedHint'))
  assert.ok(zhTexts.includes('langDeployDefault'))
  zhModel.dispose()
})

test('TC-43: 用户层脏语言按无效处理并给出修复路径', async () => {
  const react = createFakeReact()
  const primitives = { SegmentedControl: createSegmentedControlMock() }
  const { SkillSwitchPanel, SwitchPanelModel } = await loadClientModel('src/client.js', react, primitives)
  const form = createLayeredConfigForm({}, { language: 'fr' })
  const model = new SwitchPanelModel(form)
  const snap = model.getSnapshot()
  assert.equal(snap.corrupted, true, '用户层非标语言算损坏')
  assert.equal(snap.langValue, 'auto')
  assert.equal(snap.langConfigured, false, '脏语言不得被当成正常已配置')
  react.__reset()
  const tree = SkillSwitchPanel({
    t: (k) => k,
    actions: { form },
    useLocaleActive: (selector) => selector(undefined),
  })
  const texts = collectText(tree)
  assert.ok(texts.includes('langUnsetHint'), '脏用户层应显示未设置提示')
  assert.equal(texts.includes('langNote'), false, '脏用户层不得显示正常已配置提示')
  const repairBtn = collectElements(tree).find(
    (el) => Array.isArray(el.children) && el.children.includes('repair') && el.props && el.props.onClick,
  )
  assert.ok(repairBtn, '必须保留修复按钮')
  const ops = model.buildRepairOps()
  assert.ok(ops.some((o) => o.op === 'unset' && o.path[0] === 'language'), '修复应 unset 脏 language')
  assert.equal(await model.repairConfig(true), true)
  assert.equal(form.getSnapshot().user.language, undefined, '修复后用户层 language 键被清除')
  assert.equal(model.getSnapshot().corrupted, false, '修复后不再损坏')
  model.dispose()

  // 正对照：用户层显式 null 仍是合法覆盖（保持 TC-33 新增断言）。
  const nulled = createLayeredConfigForm({ language: 'zh' }, { language: null })
  const nulledModel = new SwitchPanelModel(nulled)
  assert.equal(nulledModel.getSnapshot().langConfigured, true)
  assert.equal(nulledModel.getSnapshot().langValue, 'auto')
  assert.equal(nulledModel.getSnapshot().langAutoLocked, false)
  nulledModel.dispose()
})

test('TC-44: 未配置语言时提示与生效描述一致（zh/en/未设置宿主 × 未配置/显式）', async () => {
  const document = createFakeDocument()
  const react = createFakeReact()
  const primitives = { SegmentedControl: createSegmentedControlMock() }
  const { apply, SkillSwitchPanel, normalizeHostLanguage } = await loadClientModel(
    'lib/client.js', react, primitives, { document },
  )
  const { ctx, log } = createApplyContext()
  apply(ctx)
  const { zh, en } = log.locales[0].dictionaries

  const cases = [
    { pref: 'zh', language: undefined, host: 'zh', prefix: 'Superpower Skill：', dict: zh, note: 'langUnsetHint' },
    { pref: 'en', language: undefined, host: 'en', prefix: 'Superpower Skill:', dict: en, note: 'langUnsetHint' },
    { pref: undefined, language: undefined, host: 'en', prefix: 'Superpower Skill:', dict: zh, note: 'langUnsetHint' },
    { pref: 'zh', language: 'en', host: 'zh', prefix: 'Superpower Skill:', dict: zh, note: 'langNote' },
    { pref: 'en', language: 'zh', host: 'en', prefix: 'Superpower Skill：', dict: en, note: 'langNote' },
    { pref: 'ja', language: undefined, host: 'en', prefix: 'Superpower Skill:', dict: zh, note: 'langUnsetHint' },
  ]
  for (const c of cases) {
    const form = createLayeredConfigForm({}, c.language === undefined ? {} : { language: c.language })
    const t = (key) => c.dict[key] ?? key
    react.__reset()
    const tree = SkillSwitchPanel({
      t,
      actions: { form },
      useLocaleActive: (selector) => selector({ status: 'ready', value: { preference: c.pref } }),
    })
    const model = react.__refs[0].current
    assert.equal(normalizeHostLanguage(c.pref), c.host)
    const snap = model.getSnapshot()
    assert.equal(snap.langValue, c.language ?? 'auto')
    assert.equal(snap.langConfigured, c.language !== undefined, '仅显式语言算已配置')
    const first = model.getVisibleSkills(normalizeHostLanguage(c.pref))[0]
    assert.ok(first.displayText.startsWith(c.prefix), `pref=${String(c.pref)} lang=${String(c.language)} 描述语言不符: ` + first.displayText.slice(0, 30))
    const texts = collectText(tree)
    assert.ok(texts.includes(c.dict[c.note]), `pref=${String(c.pref)} lang=${String(c.language)} 应显示提示 ${c.note}`)
    if (c.note === 'langUnsetHint') {
      assert.ok(c.dict.langUnsetHint.includes(c.dict === zh ? '跟随宿主界面语言' : 'follows the Host UI language'))
      assert.equal(texts.includes(c.dict.langNote), false, '未配置态不得显示正常已配置提示')
    } else {
      assert.equal(texts.includes(c.dict.langUnsetHint), false, '显式配置态不得显示未设置提示')
    }
    // 直接渲染出的描述文本也必须与生效语言一致（不只信模型字段）。
    const descEl = findElement(tree, (el) => el.props?.className === 'spSwDesc')
    assert.ok(descEl && String(descEl.children[0]).startsWith(c.prefix), '渲染出的首条描述语言必须一致')
    model.dispose()
  }
})

/** 极简假 document：只实现 apply 样式注入/回收用到的 head、querySelector 与 createElement。 */
function createFakeDocument() {
  const head = {
    children: [],
    appendChild(node) {
      node.parent = head
      head.children.push(node)
    },
  }
  return {
    head,
    querySelector(selector) {
      return head.children.find((node) => {
        if (node.tagName !== 'style') return false
        const expected = 'style[data-plugin=' + JSON.stringify(node.dataset.plugin)
          + '][data-path=' + JSON.stringify(node.dataset.path) + ']'
        return expected === selector
      }) ?? null
    },
    createElement(tagName) {
      return {
        tagName,
        dataset: {},
        textContent: '',
        parent: null,
        remove() {
          if (!this.parent) return
          const index = this.parent.children.indexOf(this)
          if (index >= 0) this.parent.children.splice(index, 1)
        },
      }
    },
  }
}

/**
 * 假宿主 ctx：effect 立即执行并收集 disposer。
 *
 * whileServed 忠实复现宿主语义（dsh-client-ui-settings 的 config-form.ts）：
 * 以「任一命名空间已 serve」（namespaces.some）触发，且 register 在 off 为 undefined 时
 * 只调用一次。served 集合由 setServed 驱动，测试可复现「先只 serve 一个、再 serve 另一个」。
 */
function createApplyContext(initialServed = ['superpowers', 'locale']) {
  const log = { effects: [], disposers: [], locales: [], whileServed: [], injected: [], registered: [] }
  const served = new Set(initialServed)
  const watchers = []
  const sync = () => {
    for (const watcher of [...watchers]) {
      if (watcher.running) continue
      const watched = watcher.namespaces.some((namespace) => served.has(namespace))
      if (watched && watcher.off === undefined) {
        // register 内部可能同步再调 whileServed（本插件的嵌套写法）：标记在飞，
        // 避免递归 sync 把同一个 watcher 再注册一遍（宿主由订阅机制天然避免）。
        watcher.running = true
        try {
          watcher.off = watcher.register(new Set(served))
        } finally {
          watcher.running = false
        }
      } else if (!watched && watcher.off !== undefined) {
        watcher.off()
        watcher.off = undefined
      }
    }
  }
  const ctx = {
    effect(factory, label) {
      log.effects.push(label)
      const disposer = factory()
      if (typeof disposer === 'function') log.disposers.push(disposer)
      return disposer
    },
    locale: {
      register(ns, dictionaries) {
        log.locales.push({ ns, dictionaries })
        return () => {}
      },
    },
    configForms: {
      whileServed(namespaces, register) {
        log.whileServed.push([...namespaces])
        const watcher = { namespaces: [...namespaces], register, off: undefined, running: false }
        watchers.push(watcher)
        sync()
        return () => {
          const index = watchers.indexOf(watcher)
          if (index >= 0) watchers.splice(index, 1)
          if (watcher.off !== undefined) {
            watcher.off()
            watcher.off = undefined
          }
        }
      },
      get(namespace) {
        return { namespace }
      },
    },
    slots: {
      inject(name, register) {
        log.injected.push(name)
        return register()
      },
      register(options, component) {
        log.registered.push({ options, component })
        return () => {}
      },
    },
  }
  return {
    ctx,
    log,
    setServed(...namespaces) {
      for (const namespace of namespaces) served.add(namespace)
      sync()
    },
  }
}

test('TC-26: apply 装配层运行时接线：样式注入/回收、字典与插槽注册', async () => {
  const document = createFakeDocument()
  // 读构建产物：npm test 先 build，src 的改动才会进入 lib/client.js。
  const { apply } = await loadClientModel('lib/client.js', null, null, { document })
  const pkg = JSON.parse(await readFile(resolve('package.json'), 'utf8'))

  const { ctx, log } = createApplyContext()
  apply(ctx)

  // 样式节点恰好一个，且是真实 CSS（不是空串）
  assert.equal(document.head.children.length, 1, 'apply 后必须恰好注入一个 style 节点')
  assert.ok(document.head.children[0].textContent.includes('.spSw'), 'style 节点必须带真实 CSS')

  // locale 字典恰好注册一次
  assert.equal(log.locales.length, 1, '字典必须恰好注册一次')
  assert.equal(log.locales[0].ns, 'dsh-superpower')
  assert.deepEqual(Object.keys(log.locales[0].dictionaries).sort(), ['en', 'zh'])

  // 跨命名空间页面经嵌套 whileServed 挂载（宿主是「任一就绪」语义，必须逐个等）：
  // 插槽 key 用包名常量（数组来自 vm realm，先展开成本 realm 再比，否则 deepEqual 会因原型不同误报）
  assert.deepEqual(log.whileServed, [['superpowers'], ['locale']])
  assert.equal(log.injected[0], 'plugins.bundle.config')
  assert.equal(log.registered.length, 1)
  const { options, component } = log.registered[0]
  assert.equal(options.name, 'plugins.bundle.config')
  assert.equal(options.key, pkg.name, '插槽 key 必须是安装后的包名')
  assert.equal(options.locale, 'dsh-superpower')
  assert.equal(typeof component, 'function')
  const injected = options.inject()
  assert.equal(injected.hooks.switches, undefined, '面板不消费 hooks.switches，不得再声明')
  assert.equal(injected.hooks.localeActive.namespace, 'locale')
  assert.equal(injected.actions.form.namespace, 'superpowers')

  // 依次执行全部 disposer：样式节点必须被回收为 0
  for (const dispose of log.disposers) dispose()
  assert.equal(document.head.children.length, 0, 'disposer 必须删除样式节点')
})

test('TC-36: 中英字典键集一致，resetHint 不再承诺全部开启', async () => {
  const document = createFakeDocument()
  const { apply } = await loadClientModel('lib/client.js', null, null, { document })
  const { ctx, log } = createApplyContext()
  apply(ctx)

  const { zh, en } = log.locales[0].dictionaries
  assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort(), '中英字典的键集必须完全一致')

  // 两个批量按钮的提示必须分开：resetHint 说的是「回到继承层或默认值」。
  assert.equal(typeof zh.enableAllHint, 'string')
  assert.equal(typeof en.enableAllHint, 'string')
  assert.notEqual(zh.resetHint, zh.enableAllHint)
  assert.ok(!/全部.*开启|回到默认开启/.test(zh.resetHint), '中文 resetHint 不得再承诺全部开启：' + zh.resetHint)
  assert.ok(!/all 15 skills return to enabled/i.test(en.resetHint), '英文 resetHint 不得再承诺全部开启：' + en.resetHint)

  // 语言锁定提示也必须双语齐全，且说明 unset 会被改写成继承值。
  assert.ok(zh.langDeployDefault.includes('{lang}'))
  assert.ok(en.langDeployDefault.includes('{lang}'))
  assert.equal(typeof zh.langAutoLockedHint, 'string')
  assert.equal(typeof en.langAutoLockedHint, 'string')
})

test('TC-38: 语言 tabpanel 的 display 规则不得压过 hidden 属性', async () => {
  const document = createFakeDocument()
  const { apply } = await loadClientModel('lib/client.js', null, null, { document })
  apply(createApplyContext().ctx)
  const css = document.head.children[0].textContent

  /* 对「可见」与「hidden」两种元素状态做层叠判定：只解析 .spSwLangPanel 的简单选择器
     （类、[hidden]、:not([hidden])）。未知形状返回 unknown 让测试报红，避免规则演进后
     门禁静默失效。UA 的 [hidden]{display:none} 不在作者样式里，所以 hidden 态允许没有
     作者 display 规则，但绝不允许作者样式把它重新显示出来。 */
  const displayFor = (hidden) => {
    let winner = null
    for (const [, rawSelector, body] of css.matchAll(/([^{}\n]+)\{([^}]*)\}/g)) {
      const selector = rawSelector.trim()
      if (!selector.startsWith('.spSwLangPanel')) continue
      let rest = selector.slice('.spSwLangPanel'.length)
      let specificity = 10
      let matches = true
      while (rest.length > 0) {
        if (rest.startsWith(':not([hidden])')) {
          if (hidden) matches = false
          specificity += 10
          rest = rest.slice(':not([hidden])'.length)
        } else if (rest.startsWith('[hidden]')) {
          if (!hidden) matches = false
          specificity += 10
          rest = rest.slice('[hidden]'.length)
        } else {
          return { unknown: selector }
        }
      }
      if (!matches) continue
      const display = /(?:^|;)\s*display\s*:\s*([^;]+)/.exec(body)
      if (display && (!winner || specificity >= winner.specificity)) {
        winner = { value: display[1].trim(), specificity, selector }
      }
    }
    return winner
  }

  const visible = displayFor(false)
  assert.ok(visible && visible.value === 'flex', '可见面板必须保持 flex 布局: ' + JSON.stringify(visible))

  const hidden = displayFor(true)
  assert.ok(
    hidden === null || hidden.value === 'none',
    'hidden 面板不得被作者样式重新显示（会压过 UA 的 [hidden]{display:none}）: ' + JSON.stringify(hidden),
  )
})

test('TC-32: 脚本隔离 iframe 中样式必须注入承载页面的 document', async () => {
  const iframeDocument = createFakeDocument()
  const hostDocument = createFakeDocument()
  // 脚本隔离模式：工厂在隐藏的同源 iframe 里执行，React 树渲染在主页面。
  const { apply } = await loadClientModel('lib/client.js', null, null, {
    document: iframeDocument,
    windowParent: { document: hostDocument },
  })

  const { ctx, log } = createApplyContext()
  apply(ctx)

  assert.equal(iframeDocument.head.children.length, 0, '样式不得落进不可见的 iframe 文档')
  assert.equal(hostDocument.head.children.length, 1, '样式必须注入承载页面的 document')
  assert.ok(hostDocument.head.children[0].textContent.includes('.spSw'), '注入的必须是真实 CSS')

  for (const dispose of log.disposers) dispose()
  assert.equal(hostDocument.head.children.length, 0, 'disposer 必须从承载页面回收样式节点')
})

test('TC-27: whileServed 是「任一就绪」语义，面板必须等两个命名空间都到位才注册', async () => {
  const document = createFakeDocument()
  const { apply } = await loadClientModel('lib/client.js', null, null, { document })
  const { ctx, log, setServed } = createApplyContext([])
  apply(ctx)

  // 只 serve settings：宿主 some 语义会触发外层回调，但 locale 未到位，不得注册。
  setServed('superpowers')
  assert.equal(log.registered.length, 0, '只 serve 一个命名空间时不得注册面板')
  assert.equal(log.injected.length, 0, '只 serve 一个命名空间时不得注入插槽')

  // locale 到达后才注册，且恰好一次，两个 form 都能取到。
  setServed('locale')
  assert.equal(log.registered.length, 1, '两个命名空间都到位后必须恰好注册一次')
  assert.equal(log.injected.length, 1)
  const injected = log.registered[0].options.inject()
  assert.equal(injected.hooks.localeActive.namespace, 'locale')

  // 再次同步不得重复注册：宿主 register 只在 off 为 undefined 时调用一次。
  setServed('superpowers')
  assert.equal(log.registered.length, 1, '重复同步不得重复注册')
})

test('TC-45: 面板 intro 的技能数必须由 SKILL_CATALOG 派生，删一项文案随之变化', async () => {
  const source = await readFile(resolve('src/client.js'), 'utf8')
  const lines = source.split('\n')
  const catalogStart = lines.findIndex((line) => line.includes('const SKILL_CATALOG = ['))
  assert.ok(catalogStart >= 0, '必须找到 SKILL_CATALOG 声明')
  const firstEntry = lines.findIndex((line, index) => index > catalogStart && /^\s+\{ name: '/.test(line))
  assert.ok(firstEntry > catalogStart, '必须找到第一个技能条目')
  const mutated = [...lines.slice(0, firstEntry), ...lines.slice(firstEntry + 1)].join('\n')

  const dir = await mkdtemp(join(tmpdir(), 'sp-intro-'))
  try {
    const file = join(dir, 'client.js')
    await writeFile(file, mutated)
    const document = createFakeDocument()
    const { apply, SKILL_CATALOG } = await loadClientModel(file, null, null, { document })
    const { ctx, log } = createApplyContext()
    apply(ctx)

    const { zh, en } = log.locales[0].dictionaries
    assert.equal(SKILL_CATALOG.length, 14, '前置：目录里确实少了一项')
    assert.ok(zh.intro.includes(String(SKILL_CATALOG.length)), '中文 intro 必须随目录变化: ' + zh.intro)
    assert.ok(en.intro.includes(String(SKILL_CATALOG.length)), '英文 intro 必须随目录变化: ' + en.intro)
    assert.equal(zh.intro.includes('15'), false, '中文 intro 不得残留硬编码 15')
    assert.equal(en.intro.includes('15'), false, '英文 intro 不得残留硬编码 15')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
