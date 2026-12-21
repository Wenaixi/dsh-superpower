/**
 * @wenaixi/dsh-superpower — SkillCatalog 状态一致性与故障自愈专项测试
 *
 * 覆盖两个生命周期缺陷：
 * - #30：listCandidates 在 await isDirModified 期间被并发 invalidate() 抽掉快照，
 *        await 之后仍拿 await 之前算出的布尔值做决策，最终在 null 上做非空断言
 *        （带 switches 时直接 TypeError）。修复后必须在 await 之后重新读取状态。
 * - #32：SKILL.md 的 stat 非「缺失」类错误（EACCES/EIO/ELOOP…）曾被一律记成
 *        missing 并写入 null 指纹，下一轮 null === null 判「未变」，错误被永久缓存、
 *        技能静默消失。修复后必须记入 loadErrors、写哨兵指纹并在下一轮重试。
 *
 * 探针：
 * - #30 在 isDirModified 的 await 之后插入 0ms 定时器触发 invalidate，
 *   精确复现「失效落在探测与决策之间」的窗口（方法在运行时可被覆盖）。
 * - #32 用自引用链接制造真实的非 ENOENT stat 错误（Windows 用目录 junction，
 *   POSIX 用相对符号链接，都无需管理员权限），不依赖任何模块级 mock。
 *
 * 第 15 轮补充（编号来自该轮审查）：
 * - #27：SKILL.md 的读取失败（带 fs errno）曾被真实 stat 指纹永久缓存，
 *        技能静默消失直到文件再变。修复后必须写哨兵指纹，下一轮自愈。
 * - #30：skillDir 下指向目录的符号链接被静默跳过。修复后必须纳入编目，
 *        且 isDirModified 与扫描共用同一分类，不得因此误判「已变化」每轮重扫。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import superpowersPlugin, { SkillCatalog, SkillDocument, apply, collectDirEntries } from '../lib/superpowers.js'
import { freshRegistry } from './lib/harness-common.mjs'

const SKILL_COUNT = 3

async function makeSkillDir() {
  const base = await mkdtemp(join(tmpdir(), 'sp-resilience-'))
  for (let i = 0; i < SKILL_COUNT; i += 1) {
    const name = 'skill-' + String(i).padStart(2, '0')
    await mkdir(join(base, name))
    await writeFile(join(base, name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${name}\n---\nbody`)
  }
  return base
}

test('#30 isDirModified 探测期间失效：不在过期状态上做非空断言', async () => {
  const base = await makeSkillDir()
  try {
    const catalog = new SkillCatalog(base)
    // 预热：快照与指纹都已就绪，下一轮才会真正进入 isDirModified 探测。
    await catalog.listCandidates('probe', 10)

    const originalProbe = catalog.isDirModified.bind(catalog)
    let probes = 0
    let invalidateOnProbe = false
    catalog.isDirModified = async (signal) => {
      probes += 1
      const modified = await originalProbe(signal)
      if (invalidateOnProbe) {
        invalidateOnProbe = false
        // 探测让出事件循环期间，外部失效（volatile-update / skills/change）
        // 同步清空 cachedCandidates 与 lastScan*。
        await new Promise((resolve) => {
          setTimeout(() => {
            catalog.invalidate()
            resolve()
          }, 0)
        })
      }
      return modified
    }

    const switches = { disabled: { 'skill-00': true }, language: 'zh' }
    for (let round = 0; round < 30; round += 1) {
      await catalog.listCandidates('probe', 10) // 每轮重新预热
      probes = 0
      invalidateOnProbe = true
      // 修复前：needsDiskScan 在 await 前被算成 false，await 后 cachedCandidates
      // 已被清空，非空断言返回 null，带 switches 时在 null 上 map 抛 TypeError。
      const result = await catalog.listCandidates('probe', 10, { switches })
      assert.ok(Array.isArray(result), `第 ${round} 轮返回值不是数组`)
      assert.equal(result.length, SKILL_COUNT, `第 ${round} 轮技能数量不对`)
      assert.equal(result.find((c) => c.name === 'skill-00')?.invocation.modelInvocable, false, `第 ${round} 轮 switches 未生效`)
      assert.ok(probes >= 1, `第 ${round} 轮未经过探测`)
    }
  } finally {
    await rm(base, { recursive: true, force: true }).catch(() => {})
  }
})

test('#32 SKILL.md 的 stat 故障不被当作缺失，且下一轮重试自愈', async () => {
  const base = await mkdtemp(join(tmpdir(), 'sp-stat-error-'))
  try {
    await mkdir(join(base, 'demo'))
    // 制造真实的非 ENOENT stat 错误：SKILL.md 是指向自身的链接（解析循环 -> ELOOP）。
    // Windows 的目录 junction 无需管理员权限；POSIX 的相对符号链接天然自引用。
    if (process.platform === 'win32') {
      await symlink(join(base, 'demo', 'SKILL.md'), join(base, 'demo', 'SKILL.md'), 'junction')
    } else {
      await symlink('SKILL.md', join(base, 'demo', 'SKILL.md'))
    }

    const catalog = new SkillCatalog(base)
    let scans = 0
    const originalScan = catalog.scan.bind(catalog)
    catalog.scan = async (options) => {
      scans += 1
      return originalScan(options)
    }

    await catalog.listCandidates('probe', 10)
    const integrity = catalog.verifyIntegrity()
    // 修复前：ELOOP 被记成 SKILL.md 缺失，loadErrors 为空。
    assert.ok(!integrity.missingSkillMd.includes('demo'), 'stat 故障被误记为 SKILL.md 缺失')
    assert.equal(integrity.errors.length, 1, 'stat 故障应记入 loadErrors')

    // 下一轮必须再次扫描：哨兵指纹永远不等于真实 stat，错误因此可自愈。
    // 修复前指纹是 null 且错误仍是 null，探测判定「未变」，计数保持 0。
    scans = 0
    await catalog.listCandidates('probe', 10)
    assert.ok(scans >= 1, '故障未被重试：下一轮没有重新扫描')
  } finally {
    await rm(join(base, 'demo', 'SKILL.md'), { force: true }).catch(() => {})
    await rm(base, { recursive: true, force: true }).catch(() => {})
  }
})

test('#27 SKILL.md 读取失败不被真实指纹永久缓存，下一轮自愈', async () => {
  const base = await mkdtemp(join(tmpdir(), 'sp-read-error-'))
  try {
    await mkdir(join(base, 'demo'))
    await writeFile(join(base, 'demo', 'SKILL.md'), '---\nname: demo\ndescription: d\n---\nbody')

    const catalog = new SkillCatalog(base)
    const originalFromFile = SkillDocument.fromFile
    let reads = 0
    SkillDocument.fromFile = async (filePath, signal) => {
      reads += 1
      if (reads === 1) {
        // 第一次读盘瞬时失败：真实 fs 错误由系统调用产生，带 syscall 与 errno 风格的 code。
        throw Object.assign(new Error('EACCES: permission denied, open ' + filePath), {
          code: 'EACCES',
          syscall: 'open',
        })
      }
      return originalFromFile(filePath, signal)
    }
    try {
      const first = await catalog.listCandidates('probe', 10)
      assert.equal(first.length, 0, '首次读取失败时目录确实为空')
      assert.equal(catalog.verifyIntegrity().errors.length, 1, '读取失败必须记入 loadErrors')

      // 修复前：真实 stat 指纹留在缓存里，第二轮探测判「未变」，技能永久缺席。
      const second = await catalog.listCandidates('probe', 10)
      assert.ok(second.some((c) => c.name === 'demo'), '瞬时读取失败后下一轮必须自愈')
      assert.equal(reads, 2, '第二轮必须真正重读 SKILL.md')
    } finally {
      SkillDocument.fromFile = originalFromFile
    }
  } finally {
    await rm(base, { recursive: true, force: true }).catch(() => {})
  }
})

test('指向目录的符号链接被纳入编目，且不导致每轮重扫（第 15 轮 #30）', async (t) => {  const base = await mkdtemp(join(tmpdir(), 'sp-link-'))
  const target = await mkdtemp(join(tmpdir(), 'sp-link-target-'))
  try {
    await mkdir(join(target, 'linked-skill'))
    await writeFile(join(target, 'linked-skill', 'SKILL.md'), '---\nname: linked-skill\ndescription: l\n---\nbody')
    try {
      // Windows 的目录 junction 无需管理员权限；POSIX 用普通目录符号链接。
      await symlink(join(target, 'linked-skill'), join(base, 'linked'), process.platform === 'win32' ? 'junction' : 'dir')
    } catch (err) {
      if (err && (err.code === 'EPERM' || err.code === 'EACCES' || err.code === 'ENOSYS')) {
        t.skip(`平台不允许创建目录链接: ${err.code}`)
        return
      }
      throw err
    }

    const catalog = new SkillCatalog(base)
    let scans = 0
    const originalScan = catalog.scan.bind(catalog)
    catalog.scan = async (options) => {
      scans += 1
      return originalScan(options)
    }

    const first = await catalog.listCandidates('probe', 10)
    assert.ok(first.some((c) => c.name === 'linked-skill'), '符号链接目录必须被纳入编目')
    assert.deepEqual(catalog.verifyIntegrity().errors, [], '合法链接不得记入 loadErrors')

    // isDirModified 必须与扫描共用同一分类：只修扫描侧时这里会因目录集合不匹配而重扫。
    scans = 0
    const second = await catalog.listCandidates('probe', 10)
    assert.ok(second.some((c) => c.name === 'linked-skill'), '第二轮必须保留链接目录')
    assert.equal(scans, 0, '指纹稳定时不得因链接目录误判变化而重扫')
  } finally {
    await rm(base, { recursive: true, force: true }).catch(() => {})
    await rm(target, { recursive: true, force: true }).catch(() => {})
  }
})

/** 最小假宿主 ctx：只实现 apply 接线用到的面，并捕获 provider 工厂。 */
function createProviderContext() {
  const captured = { factory: null }
  const ctx = {
    logger: { info() {}, warn() {}, debug() {} },
    fiber: {},
    inject(names, callback) {
      callback({ get: () => undefined })
    },
    effect(factory) {
      const disposer = factory()
      return typeof disposer === 'function' ? disposer : () => {}
    },
    on() {
      return () => {}
    },
    skills: {
      registerProvider(factory) {
        captured.factory = factory
        return () => {}
      },
    },
  }
  return { ctx, captured }
}

test('#10 目录残缺时 list 返回 complete:false，故障消失后恢复完整数组', async () => {
  const base = await mkdtemp(join(tmpdir(), 'sp-complete-'))
  try {
    await mkdir(join(base, 'demo'))
    await writeFile(join(base, 'demo', 'SKILL.md'), '---\nname: demo\ndescription: d\n---\nbody')

    const originalFromFile = SkillDocument.fromFile
    let reads = 0
    SkillDocument.fromFile = async (filePath, signal) => {
      reads += 1
      if (reads === 1) {
        // 一次瞬时读盘故障：带 syscall 才是「文件系统错误」而不是 YAML/结构错误。
        throw Object.assign(new Error('EACCES: permission denied, open ' + filePath), {
          code: 'EACCES',
          syscall: 'open',
        })
      }
      return originalFromFile(filePath, signal)
    }
    try {
      const { ctx, captured } = createProviderContext()
      apply(ctx, { providerName: 'probe', skillDir: base, disabled: {}, language: undefined })
      assert.equal(typeof captured.factory, 'function', 'apply 未注册 provider 工厂')
      const provider = captured.factory({ signal: new AbortController().signal, invalidate() {} })

      const broken = await provider.list({})
      assert.ok(!Array.isArray(broken), '残缺目录必须返回显式 observation 而不是裸数组')
      assert.equal(broken.complete, false, '残缺目录不得被标为 complete')
      assert.deepEqual(broken.candidates, [], '读取失败的技能不得出现在候选里')

      const healed = await provider.list({})
      assert.ok(Array.isArray(healed), '故障消失后必须恢复裸数组（complete 简写）')
      assert.equal(healed.length, 1, '故障消失后技能必须回归')
    } finally {
      SkillDocument.fromFile = originalFromFile
    }
  } finally {
    await rm(base, { recursive: true, force: true }).catch(() => {})
  }
})

test('缺失 skillDir 是完整的空目录：complete 恒 true 且只扫描一次（第 33 轮 #10）', async () => {
  const base = await mkdtemp(join(tmpdir(), 'sp-missing-root-'))
  const missing = join(base, 'not-created')
  try {
    const catalog = new SkillCatalog(missing)
    let scans = 0
    const originalScan = catalog.scan.bind(catalog)
    catalog.scan = async (options) => {
      scans += 1
      return originalScan(options)
    }

    // 修复前：缺失根走 invalidate()，指纹恒为 null，有界重扫后置 incomplete，
    // isLastScanComplete() 永远 false，provider 每轮都重扫并重复告警。
    const first = await catalog.listCandidates('probe', 10)
    assert.deepEqual(first, [], '缺失根必须返回空清单')
    assert.equal(catalog.isLastScanComplete(), true, '缺失根是完整的空目录，不得标为不完整')
    assert.equal(catalog.verifyIntegrity().ok, true, '完整的缺失根空目录仍应健康')
    assert.equal(scans, 1, '首轮必须真正扫描一次')

    const second = await catalog.listCandidates('probe', 10)
    assert.deepEqual(second, [], '第二轮仍为空清单')
    assert.equal(catalog.isLastScanComplete(), true, '第二轮仍必须完整')
    assert.equal(catalog.verifyIntegrity().ok, true, '第二轮缺失根空目录仍应健康')
    assert.equal(scans, 1, '根缺失未变化时不得重复扫描')

    // 目录重新出现：rootMissing 指纹必须判「已变化」，新技能要能进来。
    await mkdir(join(missing, 'demo'), { recursive: true })
    await writeFile(join(missing, 'demo', 'SKILL.md'), '---\nname: demo\ndescription: d\n---\nbody')
    const third = await catalog.listCandidates('probe', 10)
    assert.equal(third.length, 1, '目录重新出现后技能必须回归')
    assert.equal(third[0]?.name, 'demo')
    assert.equal(catalog.isLastScanComplete(), true, '目录恢复后仍必须完整')
    assert.equal(scans, 2, '目录重新出现必须触发一次重扫')
  } finally {
    await rm(base, { recursive: true, force: true }).catch(() => {})
  }
})

test('未指定 language 时默认英文描述（与宿主 FALLBACK_LOCALE 一致）', async () => {
  const base = await mkdtemp(join(tmpdir(), 'sp-lang-'))
  try {
    await mkdir(join(base, 'demo'))
    await writeFile(
      join(base, 'demo', 'SKILL.md'),
      '---\nname: demo\ndescription: "Superpower Skill: English description"\ndescription_zh: 中文描述\n---\nbody',
    )
    const catalog = new SkillCatalog(base)
    const fallback = await catalog.listCandidates('probe', 10)
    assert.ok(
      fallback[0]?.description.startsWith('Superpower Skill: '),
      '未指定语言必须默认英文: ' + fallback[0]?.description,
    )
    const zh = await catalog.listCandidates('probe', 10, { language: 'zh' })
    assert.equal(zh[0]?.description, '中文描述', '显式 zh 仍取中文')
  } finally {
    await rm(base, { recursive: true, force: true }).catch(() => {})
  }
})

test('目录枚举期间取消在条目之间穿透（opendir 增量语义）', async () => {
  const controller = new AbortController()
  async function* fakeDir() {
    yield { name: 'a' }
    controller.abort()
    yield { name: 'b' }
  }
  await assert.rejects(
    () => collectDirEntries(fakeDir(), controller.signal),
    (err) => err?.name === 'AbortError',
    '取消必须在下一批条目抛出 AbortError',
  )
})

test('有界重扫耗尽仍无指纹时 verifyIntegrity().ok 必须为 false', async () => {
  const base = await mkdtemp(join(tmpdir(), 'sp-exhausted-ok-'))
  try {
    await mkdir(join(base, 'demo'))
    await writeFile(join(base, 'demo', 'SKILL.md'), '---\nname: demo\ndescription: d\n---\nbody')
    const catalog = new SkillCatalog(base)
    const originalFromFile = SkillDocument.fromFile
    let reads = 0
    SkillDocument.fromFile = async (filePath, signal) => {
      if (String(filePath).startsWith(base)) {
        reads += 1
        catalog.invalidate()
      }
      return originalFromFile(filePath, signal)
    }
    try {
      const list = await catalog.listCandidates('probe', 10)
      assert.equal(reads, 3, '初始扫描 + 两次有界重扫')
      assert.deepEqual(list, [])
      assert.equal(catalog.isLastScanComplete(), false)
      const report = catalog.verifyIntegrity()
      assert.equal(report.ok, false, '扫描不完整时 ok 不得假绿')
      assert.equal(report.total, 0)
      assert.equal(report.errors.length, 0)
      assert.equal(report.missingSkillMd.length, 0)
      assert.equal(report.duplicates.length, 0)
    } finally {
      SkillDocument.fromFile = originalFromFile
    }
  } finally {
    await rm(base, { recursive: true, force: true }).catch(() => {})
  }
})

test('注册无关技能提供者后下一次列表不触发本插件 scan 或重读 SKILL.md', async () => {
  const base = await makeSkillDir()
  const ctx = await freshRegistry()
  const norm = (p) => resolve(String(p)).toLowerCase()
  const originalScan = SkillCatalog.prototype.scan
  const originalFromFile = SkillDocument.fromFile
  let scans = 0
  let reads = 0
  let fiber
  let otherDispose
  try {
    fiber = await ctx.plugin(superpowersPlugin, {
      providerName: 'probe',
      skillDir: base,
      disabled: {},
      language: undefined,
    })
    const first = await ctx.skills.list()
    assert.equal(first.length, 3)

    SkillCatalog.prototype.scan = function countedScan(...args) {
      scans += 1
      return originalScan.apply(this, args)
    }
    SkillDocument.fromFile = async function countedFromFile(filePath, signal) {
      if (norm(filePath).startsWith(norm(base))) reads += 1
      return originalFromFile.call(SkillDocument, filePath, signal)
    }
    scans = 0
    reads = 0
    otherDispose = ctx.skills.registerProvider(() => ({
      name: 'unrelated-provider',
      async list() {
        return []
      },
      async get() {
        return undefined
      },
    }))
    assert.equal(scans, 0, '注册动作本身不得触发本插件扫描')
    const next = await ctx.skills.list()
    assert.equal(next.length, 3, '技能仍应可见')
    assert.equal(scans, 0, '无关 provider 变化不得触发本插件 scan')
    assert.equal(reads, 0, '无关 provider 变化不得重读 SKILL.md')
  } finally {
    if (typeof otherDispose === 'function') await otherDispose()
    SkillCatalog.prototype.scan = originalScan
    SkillDocument.fromFile = originalFromFile
    if (fiber) await Promise.resolve(fiber.dispose()).catch(() => {})
    await rm(base, { recursive: true, force: true }).catch(() => {})
  }
})
