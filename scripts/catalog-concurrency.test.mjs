/**
 * @wenaixi/dsh-superpower — SkillCatalog 并发取消语义专项测试
 *
 * 覆盖两个生命周期缺陷：
 * - #13：并发查询共用一轮扫描时，首个调用者的 AbortSignal 不得连坐其它调用者；
 *        后来者自己的取消仍须立即生效，且不能打断共享扫描。
 * - #14：插件卸载（注册期寿命信号 abort）必须取消在飞的共享扫描与文档读取，
 *        且卸载后不得再发生第二轮扫描。
 *
 * 探针：给每次 SKILL.md 解析注入延迟，并把“取消”接到调用方传入的 signal 上，
 * 使「取消是否穿透到真实的文件读取链」可被观测。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import superpowersPlugin, { SkillCatalog, SkillDocument } from '../lib/superpowers.js'
import { freshRegistry } from './lib/harness-common.mjs'

const SKILL_COUNT = 15
const READ_DELAY_MS = 25

async function makeSkillDir() {
  const base = await mkdtemp(join(tmpdir(), 'sp-concurrency-'))
  for (let i = 0; i < SKILL_COUNT; i += 1) {
    const name = 'skill-' + String(i).padStart(2, '0')
    await mkdir(join(base, name))
    await writeFile(join(base, name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${name}\n---\nbody`)
  }
  return base
}

/**
 * 给每次 SKILL.md 解析注入延迟，并让传入的 signal 能中断这段延迟。
 * calls 记录真实进入文档读取的次数，用于断言卸载后不再发生第二轮扫描。
 */
function installSlowDocumentReads(delayMs = READ_DELAY_MS) {
  const original = SkillDocument.fromFile
  let calls = 0
  SkillDocument.fromFile = async (filePath, signal) => {
    calls += 1
    await new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(signal.reason)
        return
      }
      const onAbort = () => {
        clearTimeout(timer)
        reject(signal.reason)
      }
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort)
        resolve()
      }, delayMs)
      signal?.addEventListener('abort', onAbort, { once: true })
    })
    return original(filePath, signal)
  }
  return {
    get calls() {
      return calls
    },
    restore() {
      SkillDocument.fromFile = original
    },
  }
}

test('#13 并发查询：首个调用者取消不连坐其它调用者，后来者取消只影响自己', async () => {
  const base = await makeSkillDir()
  const slow = installSlowDocumentReads()
  try {
    const catalog = new SkillCatalog(base)

    // 第一轮：caller#1 带 signal 并在 60ms 后取消；caller#2 不带 signal。
    // 修复前 scan() 把 caller#1 的 signal 用在共享扫描上，caller#2 也拿到 AbortError。
    const caller1 = new AbortController()
    const first = catalog.listCandidates('probe', 10, { signal: caller1.signal })
    const second = catalog.listCandidates('probe', 10)
    setTimeout(() => caller1.abort(), 60)

    await assert.rejects(first, (err) => err?.name === 'AbortError', 'caller#1 应因自身取消而 reject')
    const skills = await second
    assert.equal(skills.length, SKILL_COUNT, `共享扫描不应被首个调用者取消，实际 ${skills.length}`)

    // 第二轮：共享扫描在飞时，后来者自己的取消必须立即 reject，且不打断共享工作。
    catalog.invalidate()
    const shared = catalog.scan({})
    const caller2 = new AbortController()
    const started = Date.now()
    const waiter = catalog.scan({ signal: caller2.signal })
    setTimeout(() => caller2.abort(), 40)

    await assert.rejects(waiter, (err) => err?.name === 'AbortError', 'caller#2 应因自身取消而立即 reject')
    const elapsed = Date.now() - started
    assert.ok(elapsed < 200, `自身取消应立即生效，实际等待 ${elapsed}ms`)
    await shared
  } finally {
    slow.restore()
    await rm(base, { recursive: true, force: true }).catch(() => {})
  }
})

test('#14 插件卸载（寿命信号 abort）取消在飞扫描且不重启', async () => {
  const ctx = await freshRegistry()
  const slow = installSlowDocumentReads()
  let fiber
  try {
    fiber = await ctx.plugin(superpowersPlugin, {})

    const started = Date.now()
    const pending = ctx.skills.list()
    // 53ms 时卸载 fiber：此时扫描刚读完约两个文件，远未完成。
    setTimeout(() => {
      Promise.resolve(fiber.dispose()).catch(() => {})
    }, 53)

    const skills = await pending
    const elapsed = Date.now() - started

    // 修复前：寿命信号无人监听，list 仍会跑完全量扫描并返回 15 个技能。
    assert.ok(skills.length < SKILL_COUNT, `卸载后不得再返回完整的 ${SKILL_COUNT} 个技能，实际 ${skills.length}`)
    assert.ok(elapsed < 250, `卸载后应立即结束，实际 ${elapsed}ms`)

    // 卸载后不得有第二轮扫描悄悄跑起来。
    const callsAtSettle = slow.calls
    await new Promise((resolve) => setTimeout(resolve, 120))
    assert.equal(slow.calls, callsAtSettle, '卸载后不得再发生第二轮扫描')
  } finally {
    slow.restore()
    // cordis 的 disposer 幂等：第二次调用可能返回 undefined，不能直接 .catch
    if (fiber) await Promise.resolve(fiber.dispose()).catch(() => {})
  }
})

test('#27 扫描在飞时 getDefinition 的回写不得被扫描误判为重名', async () => {
  const base = await mkdtemp(join(tmpdir(), 'sp-writeback-'))
  const names = ['aa-first', 'mm-middle', 'zz-last']
  try {
    for (const name of names) {
      await mkdir(join(base, name))
      await writeFile(join(base, name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${name}\n---\nbody`)
    }
    const slow = installSlowDocumentReads(40)
    try {
      const catalog = new SkillCatalog(base)
      const scanning = catalog.scan({})
      // 每份文档 40ms，此刻扫描还在前两个目录；对尚未扫到的 zz-last 触发热重读回写。
      await new Promise((resolve) => setTimeout(resolve, 10))
      const candidate = {
        name: 'zz-last',
        locator: { path: join(base, 'zz-last', 'SKILL.md'), directory: join(base, 'zz-last') },
      }
      const def = await catalog.getDefinition(candidate, 'probe')
      assert.ok(def, 'getDefinition 应能读到 zz-last')
      await scanning

      // 修复前：扫描开场 clear 后按 has(name) 判重，把 getDefinition 回写的自身条目
      // 当成重名跳过，duplicates 被污染，留下「新指纹 + 旧正文」。
      const integrity = catalog.verifyIntegrity()
      assert.deepEqual(integrity.duplicates, [], '扫描不得把自身条目判为重名')
      assert.ok(integrity.ok, '体检报告必须健康: ' + JSON.stringify(integrity))
      assert.equal(integrity.total, names.length, '三个技能都应完整入册')
    } finally {
      slow.restore()
    }
  } finally {
    await rm(base, { recursive: true, force: true }).catch(() => {})
  }
})

test('#27 getDefinition：缓存未命中热重读时 lifetimeSignal 取消读取并保留自定义原因', async () => {
  const base = await mkdtemp(join(tmpdir(), 'sp-get-life-'))
  try {
    await mkdir(join(base, 'demo'))
    await writeFile(join(base, 'demo', 'SKILL.md'), '---\nname: demo\ndescription: demo\n---\nbody')
    const catalog = new SkillCatalog(base)
    const candidate = (await catalog.listCandidates('probe', 10))[0]
    assert.ok(candidate, '预热应得到一个候选技能')
    catalog.invalidate()
    const slow = installSlowDocumentReads(150)
    try {
      const ctrl = new AbortController()
      const started = Date.now()
      const pending = catalog.getDefinition(candidate, 'probe', { lifetimeSignal: ctrl.signal })
      setTimeout(() => ctrl.abort(new Error('life-expired')), 10)
      await assert.rejects(pending, (err) => err?.message === 'life-expired')
      assert.ok(slow.calls >= 1, '确实进入了缓存未命中的热重读')
      assert.ok(Date.now() - started < 100, `取消应立即生效，实际等待 ${Date.now() - started}ms`)
    } finally {
      slow.restore()
    }
  } finally {
    await rm(base, { recursive: true, force: true }).catch(() => {})
  }
})

test('#27 getDefinition：lifetimeSignal 调用前已中止则入口拒绝且不读盘', async () => {
  const base = await mkdtemp(join(tmpdir(), 'sp-get-dead-'))
  try {
    await mkdir(join(base, 'demo'))
    await writeFile(join(base, 'demo', 'SKILL.md'), '---\nname: demo\ndescription: demo\n---\nbody')
    const catalog = new SkillCatalog(base)
    const candidate = (await catalog.listCandidates('probe', 10))[0]
    assert.ok(candidate, '预热应得到一个候选技能')
    catalog.invalidate()
    const slow = installSlowDocumentReads(150)
    try {
      const dead = new AbortController()
      dead.abort(new Error('already-dead'))
      await assert.rejects(
        catalog.getDefinition(candidate, 'probe', { lifetimeSignal: dead.signal }),
        (err) => err?.message === 'already-dead',
      )
      assert.equal(slow.calls, 0, '入口已中止不得进入文件读取')
    } finally {
      slow.restore()
    }
  } finally {
    await rm(base, { recursive: true, force: true }).catch(() => {})
  }
})

test('#27 getDefinition：query signal 与 lifetimeSignal 任一取消都立即以对应原因拒绝', async () => {
  const base = await mkdtemp(join(tmpdir(), 'sp-get-any-'))
  try {
    await mkdir(join(base, 'demo'))
    await writeFile(join(base, 'demo', 'SKILL.md'), '---\nname: demo\ndescription: demo\n---\nbody')
    const catalog = new SkillCatalog(base)
    const candidate = (await catalog.listCandidates('probe', 10))[0]
    assert.ok(candidate, '预热应得到一个候选技能')
    for (const which of ['query', 'lifetime']) {
      catalog.invalidate()
      const slow = installSlowDocumentReads(150)
      try {
        const query = new AbortController()
        const lifetime = new AbortController()
        const reason = 'reason-' + which
        const started = Date.now()
        const pending = catalog.getDefinition(candidate, 'probe', {
          signal: query.signal,
          lifetimeSignal: lifetime.signal,
        })
        setTimeout(() => (which === 'query' ? query : lifetime).abort(new Error(reason)), 10)
        await assert.rejects(pending, (err) => err?.message === reason)
        assert.ok(slow.calls >= 1, which + ' 取消前应进入热重读')
        assert.ok(Date.now() - started < 100, `${which} 取消应立即生效`)
      } finally {
        slow.restore()
      }
    }
  } finally {
    await rm(base, { recursive: true, force: true }).catch(() => {})
  }
})

test('#25 getDefinition 热重读回写必须用 locator 的真实目录名，不得沿用旧缓存条目', async () => {
  const base = await mkdtemp(join(tmpdir(), 'sp-dirname-'))
  const aaPath = join(base, 'aa', 'SKILL.md')
  const bbPath = join(base, 'bb', 'SKILL.md')
  const skillMd = (description) => `---\nname: bb\ndescription: ${description}\n---\nbody`
  try {
    await mkdir(join(base, 'bb'))
    await writeFile(bbPath, skillMd('bb-only'))
    const catalog = new SkillCatalog(base)
    // 第一轮：只有 bb，缓存里的 bb 指向 bb 自己。
    const [firstCandidate] = await catalog.listCandidates('probe', 10)
    assert.equal(firstCandidate?.name, 'bb')

    // aa 出现且声明同一个技能名：重扫按字典序先读 aa，缓存里的 bb 改指向 aa。
    await mkdir(join(base, 'aa'))
    await writeFile(aaPath, skillMd('aa-newer'))

    const original = SkillDocument.fromFile
    let releaseBbRead
    const bbGate = new Promise((resolve) => { releaseBbRead = resolve })
    let scanReachedBbRead
    const reached = new Promise((resolve) => { scanReachedBbRead = resolve })
    let bbReads = 0
    SkillDocument.fromFile = async (filePath, signal) => {
      if (filePath === bbPath) {
        bbReads += 1
        // 只卡住扫描自己那次读取；随后 getDefinition 的热重读必须放行。
        if (bbReads === 1) {
          scanReachedBbRead()
          await bbGate
        }
      }
      return original(filePath, signal)
    }
    try {
      const scanning = catalog.scan({})
      await reached
      // 此刻 aa 已入册：对旧候选（bb 目录）触发热重读回写。
      const def = await catalog.getDefinition(firstCandidate, 'probe')
      assert.ok(def, 'getDefinition 应能读到 bb')
      releaseBbRead()
      await scanning
    } finally {
      SkillDocument.fromFile = original
    }

    // 修复前：回写沿用 cached.directoryName（aa），nameDrift 被误报为真，
    // 扫描继续读 bb 时又把真实目录判成重名。
    const integrity = catalog.verifyIntegrity()
    assert.deepEqual(integrity.duplicates, [], '回写不得让扫描把真实目录判成重名')
    assert.deepEqual(
      integrity.entries.filter((entry) => entry.nameDrift).map((entry) => entry.directoryName),
      [],
      '回写不得制造假 nameDrift',
    )
  } finally {
    await rm(base, { recursive: true, force: true }).catch(() => {})
  }
})

