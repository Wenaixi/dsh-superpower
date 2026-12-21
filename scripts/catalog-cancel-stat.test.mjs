/**
 * @wenaixi/dsh-superpower — stat 取消穿透专项测试（第 21 轮 #30）
 *
 * readdir 与 SkillDocument.fromFile 都显式接收 AbortSignal，三处 stat 却没传：
 * 取消只在两次 await 之间被检查，stat 卡在慢速或网络文件系统时不能及时穿透。
 *
 * 探针：把 fs.promises.stat 换成「按路径注入 1.5 秒延迟、收到 signal 中止即立刻
 * 拒绝」的版本，模拟慢速文件系统。三个调用点各跑一轮：
 *   1. #scanInternal 的根目录 stat；
 *   2. isDirModified -> #statOrNull 的 SKILL.md stat；
 *   3. #scanInternal 循环内的 SKILL.md stat。
 * 中止后必须远早于 1.5 秒结束；修复前每轮都会等满延迟。
 *
 * 注入时机：内置模块的 ESM 具名导出在首次导入时固化，之后再改 fs.promises.stat
 * 不会反映到 `import { stat } from 'node:fs/promises'`。所以本文件只能用
 * fs.promises 的成员、绝不能以 ESM 形式导入 node:fs/promises，并且必须在动态
 * 导入被测模块之前完成替换。
 */

import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const fsp = fs.promises
const originalStat = fsp.stat
let delayPlan = null
let delayedCalls = 0

fsp.stat = async (path, options) => {
  if (delayPlan !== null && delayPlan.match(String(path))) {
    delayedCalls += 1
    await new Promise((resolve, reject) => {
      const signal = options?.signal
      const timer = setTimeout(resolve, delayPlan.ms)
      if (!signal) return // 修复前的 stat 不接收 signal，只能等满延迟
      const onAbort = () => {
        clearTimeout(timer)
        reject(new DOMException('The operation was aborted', 'AbortError'))
      }
      if (signal.aborted) return onAbort()
      signal.addEventListener('abort', onAbort, { once: true })
    })
  }
  return originalStat(path, options)
}

// 探针由文件内所有用例共享，统一在文件结束时还原。
after(() => {
  fsp.stat = originalStat
})

async function waitFor(condition, timeoutMs = 2000) {
  const started = Date.now()
  while (!condition()) {
    if (Date.now() - started > timeoutMs) return false
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  return true
}

const SLOW_MS = 1500
const BUDGET_MS = 1000
const IS_CI = Boolean(process.env.CI) && !['0', 'false'].includes(String(process.env.CI).toLowerCase())

/**
 * 注入失败不是可以静默跳过的环境例外：三处 stat 取消断言分别是根目录 stat、
 * 指纹探测 stat、扫描循环 stat 的唯一覆盖，模块加载顺序一变覆盖就会消失，
 * 而 CI 仍然全绿。CI 上必须硬失败；本地保留跳过并说明原因，方便排查。
 */
function requireInjection(t) {
  const message = '当前运行时在测试文件加载前已固化 node:fs/promises 导出，无法注入慢速 stat'
  if (IS_CI) assert.fail(message)
  t.skip(message)
}

test('#30 三处 stat 都必须响应取消，而不是等慢速文件系统返回', async (t) => {
  const base = await fsp.mkdtemp(join(tmpdir(), 'sp-cancel-stat-'))
  try {
    for (const name of ['alpha', 'beta']) {
      await fsp.mkdir(join(base, name))
      await fsp.writeFile(join(base, name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${name}\n---\nbody`)
    }
    const { SkillCatalog } = await import('../lib/superpowers.js')
    const canInject = () => delayedCalls > 0

    // 第一轮：#scanInternal 开场的根目录 stat。
    {
      const catalog = new SkillCatalog(base)
      delayPlan = { match: (p) => p === base, ms: SLOW_MS }
      delayedCalls = 0
      const lifetime = new AbortController()
      const pending = catalog.scan({ lifetimeSignal: lifetime.signal })
      if (!(await waitFor(canInject))) {
        requireInjection(t)
        return
      }
      const started = Date.now()
      lifetime.abort()
      await assert.rejects(pending, (err) => err?.name === 'AbortError', '根目录 stat 必须被取消')
      const elapsed = Date.now() - started
      assert.ok(elapsed < BUDGET_MS, `根目录 stat 未响应取消，等待了 ${elapsed}ms`)
    }

    // 第二轮：isDirModified -> #statOrNull 的 SKILL.md stat（预热后走指纹探测）。
    {
      delayPlan = null
      const catalog = new SkillCatalog(base)
      await catalog.listCandidates('probe', 10)
      delayPlan = { match: (p) => p.includes('SKILL.md'), ms: SLOW_MS }
      delayedCalls = 0
      const caller = new AbortController()
      const pending = catalog.listCandidates('probe', 10, { signal: caller.signal })
      if (!(await waitFor(canInject))) {
        requireInjection(t)
        return
      }
      const started = Date.now()
      caller.abort()
      await assert.rejects(pending, (err) => err?.name === 'AbortError', '指纹探测的 stat 必须被取消')
      const elapsed = Date.now() - started
      assert.ok(elapsed < BUDGET_MS, `指纹探测的 stat 未响应取消，等待了 ${elapsed}ms`)
    }

    // 第三轮：#scanInternal 循环内的 SKILL.md stat。
    {
      delayPlan = null
      const catalog = new SkillCatalog(base)
      delayPlan = { match: (p) => p.includes('SKILL.md'), ms: SLOW_MS }
      delayedCalls = 0
      const lifetime = new AbortController()
      const pending = catalog.scan({ lifetimeSignal: lifetime.signal })
      if (!(await waitFor(canInject))) {
        requireInjection(t)
        return
      }
      const started = Date.now()
      lifetime.abort()
      await assert.rejects(pending, (err) => err?.name === 'AbortError', '扫描循环的 stat 必须被取消')
      const elapsed = Date.now() - started
      assert.ok(elapsed < BUDGET_MS, `扫描循环的 stat 未响应取消，等待了 ${elapsed}ms`)
    }
  } finally {
    delayPlan = null
    await fsp.rm(base, { recursive: true, force: true }).catch(() => {})
  }
})

/**
 * 第 32 轮 #10：单技能目录时，循环里最后一次 SKILL.md stat 的取消必须直接拒绝 scan。
 * 有两个技能目录时，下一轮循环顶部的 throwIfAborted 会兜住取消，掩盖 stat 的 catch
 * 把 AbortError 记成读盘故障的问题；只有一个技能时后面没有任何检查点，
 * 缺守卫的话 scan 会 resolve，并把 aborted 消息留在 loadErrors 里。
 */
test('#10 单技能目录：最后一个 SKILL.md stat 被取消时必须穿透且不污染 loadErrors', async (t) => {
  const base = await fsp.mkdtemp(join(tmpdir(), 'sp-cancel-stat-solo-'))
  try {
    await fsp.mkdir(join(base, 'solo'))
    await fsp.writeFile(join(base, 'solo', 'SKILL.md'), '---\nname: solo\ndescription: solo\n---\nbody')
    const { SkillCatalog } = await import('../lib/superpowers.js')
    const catalog = new SkillCatalog(base)
    delayPlan = { match: (p) => p.includes('SKILL.md'), ms: SLOW_MS }
    delayedCalls = 0
    const lifetime = new AbortController()
    const pending = catalog.scan({ lifetimeSignal: lifetime.signal })
    if (!(await waitFor(() => delayedCalls > 0))) {
      requireInjection(t)
      return
    }
    lifetime.abort()
    await assert.rejects(pending, (err) => err?.name === 'AbortError', '单技能目录的 stat 取消必须让 scan 拒绝')
    assert.deepEqual(catalog.verifyIntegrity().errors, [], '取消不得被记入 loadErrors')
  } finally {
    delayPlan = null
    await fsp.rm(base, { recursive: true, force: true }).catch(() => {})
  }
})

/**
 * 造一个「根目录里有一个指向目录的符号链接」的目录，供两处 stat 取消用例共用。
 * 无法创建链接时跳过并返回 null（Windows 无权限且未开开发者模式）。
 */
async function makeSymlinkRoot(t) {
  const base = await fsp.mkdtemp(join(tmpdir(), 'sp-cancel-stat27-'))
  const target = join(base, 'target')
  await fsp.mkdir(target)
  await fsp.writeFile(join(target, 'SKILL.md'), '---\nname: linked\ndescription: linked\n---\nbody')
  const linked = join(base, 'linked')
  try {
    // Windows 上 junction 无需管理员权限；POSIX 用普通目录链接。
    await fsp.symlink(target, linked, process.platform === 'win32' ? 'junction' : 'dir')
  } catch (err) {
    await fsp.rm(base, { recursive: true, force: true }).catch(() => {})
    t.skip(`当前环境无法创建符号链接，跳过: ${err?.message ?? err}`)
    return null
  }
  return { base, linked }
}

/**
 * 预热指纹后，让 delayedPath 上的 stat 卡在慢速文件系统里，再中止调用者信号。
 * 已传 signal 的 stat 会立即拒绝；没传的只能等满 SLOW_MS。
 */
async function expectFastAbort(t, base, delayedPath, label) {
  const { SkillCatalog } = await import('../lib/superpowers.js')
  delayPlan = null
  const catalog = new SkillCatalog(base)
  await catalog.listCandidates('probe', 10)
  delayPlan = { match: (p) => p === delayedPath, ms: SLOW_MS }
  delayedCalls = 0
  const caller = new AbortController()
  const pending = catalog.listCandidates('probe', 10, { signal: caller.signal })
  if (!(await waitFor(() => delayedCalls > 0))) {
    requireInjection(t)
    return
  }
  const started = Date.now()
  caller.abort()
  await assert.rejects(pending, (err) => err?.name === 'AbortError', `${label} stat 必须被取消`)
  const elapsed = Date.now() - started
  assert.ok(elapsed < BUDGET_MS, `${label} stat 未响应取消，等待了 ${elapsed}ms`)
}

test('#27 isDirModified 开场的根目录 stat 必须响应取消', async (t) => {
  const fixture = await makeSymlinkRoot(t)
  if (fixture === null) return
  try {
    await expectFastAbort(t, fixture.base, fixture.base, '指纹探测的根目录')
  } finally {
    delayPlan = null
    await fsp.rm(fixture.base, { recursive: true, force: true }).catch(() => {})
  }
})

test('#27 #classifyRootEntry 对符号链接目标的 stat 必须响应取消', async (t) => {
  const fixture = await makeSymlinkRoot(t)
  if (fixture === null) return
  try {
    await expectFastAbort(t, fixture.base, fixture.linked, '符号链接分类的')
  } finally {
    delayPlan = null
    await fsp.rm(fixture.base, { recursive: true, force: true }).catch(() => {})
  }
})
