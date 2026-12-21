/**
 * Node 运行时声明门禁。
 *
 * 为什么需要它：插件只能在 DSH 宿主里运行，宿主自己声明
 * `engines.node: "^24.22.3 || >=26.13.1"`（官方检出 package.json 与 apps/cli/package.json）。
 * 插件若把 `engines.node` 写成 `>=20`，等于向用户承诺一个宿主根本不支持的运行时，
 * CI 也会在官方不支持的 Node 20 上验证，形成「本地全绿、真实环境不可用」的假象。
 *
 * 判据来源：官方 DSH 检出 package.json 的 engines.node（本文件下方常量，核对日期 2026-12-21）。
 * 常量是那一刻的宿主事实快照，不是活的事实源：升级宿主必须同步，有检出时交叉断言会强制一致。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse } from 'yaml'
import semver from 'semver'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

// 来源：官方 DSH 0.3.0-rc.4 检出的 package.json engines.node，核对日期 2026-12-21。
// 宿主升级时必须同步这个常量；有官方检出时，下方交叉断言会把它与检出逐字比对。
const HOST_NODE_RANGE_DSH_0_3_0_RC_4 = '^24.22.3 || >=26.13.1'

// 官方检出的默认位置：与插件仓库同级的 deepseek-harness（CI 上不存在，此时交叉断言 skip）。
const OFFICIAL_HARNESS_CHECKOUT = join(root, '..', 'deepseek-harness')

test('engines.node 覆盖宿主实际支持的 24.22.3 线，不得回退到 Node 20', () => {
  const declared = pkg.engines?.node
  assert.equal(typeof declared, 'string', '缺少 engines.node 声明')
  assert.ok(declared.includes('24.22.3'), 'engines.node 必须包含 24.22.3: ' + declared)
  assert.ok(declared.includes('26.13.1'), 'engines.node 必须包含 26.13.1: ' + declared)
  // `>=20` 是历史错误写法：它放行宿主明确不支持的运行时
  assert.doesNotMatch(declared, />=\s*20\b/, 'engines.node 不得再声明 Node 20: ' + declared)

  /* 子串断言挡不住 `^24.22.3 || >=26.13.1 || ^20.0.0` 或末尾追加 `|| >=18`：
     两个版本子串仍在，也没有字面 `>=20`。这里判定的是接受集合本身：
     声明的接受集合必须是宿主区间 `^24.22.3 || >=26.13.1` 的子集。 */
  if (typeof semver.subset === 'function') {
    assert.equal(
      semver.subset(declared, HOST_NODE_RANGE_DSH_0_3_0_RC_4),
      true,
      `engines.node 不得接受宿主不支持的版本: ${declared}`,
    )
  } else {
    // 老版 semver 没有 subset：逐子句取最小版本，再对样本版本做接受集合对比。
    for (const clause of declared.split('||')) {
      const min = semver.minVersion(clause.trim())
      assert.ok(min, 'engines.node 子句无法解析: ' + clause)
      assert.equal(
        semver.satisfies(min, HOST_NODE_RANGE_DSH_0_3_0_RC_4),
        true,
        `engines.node 子句 ${clause.trim()} 的最小版本 ${min} 不在宿主支持区间内`,
      )
    }
    for (const sample of ['18.0.0', '20.0.0', '22.0.0', '24.0.0', '24.22.2', '25.0.0', '26.0.0', '26.13.0']) {
      assert.equal(
        semver.satisfies(sample, declared),
        semver.satisfies(sample, HOST_NODE_RANGE_DSH_0_3_0_RC_4),
        `engines.node 与宿主对 Node ${sample} 的判定不一致: ${declared}`,
      )
    }
  }
})

test('HOST_NODE_RANGE_DSH_0_3_0_RC_4 与官方检出的 engines.node 严格相等（有检出时）', (t) => {
  /* 常量是快照，宿主升级后它会悄悄过期。环境变量 DSH_HARNESS_ROOT 优先，
     其次是同级 deepseek-harness 检出；都没有时（如 CI）skip 并说明如何启用。 */
  const candidates = [process.env.DSH_HARNESS_ROOT, OFFICIAL_HARNESS_CHECKOUT].filter(Boolean)
  const harnessRoot = candidates.find((dir) => existsSync(join(dir, 'package.json')))
  if (!harnessRoot) {
    t.skip('本机没有官方检出：设置 DSH_HARNESS_ROOT 指向 deepseek-harness 检出后此断言生效')
    return
  }
  const harnessPkg = JSON.parse(readFileSync(join(harnessRoot, 'package.json'), 'utf8'))
  assert.equal(
    HOST_NODE_RANGE_DSH_0_3_0_RC_4,
    harnessPkg.engines?.node,
    '宿主 engines.node 已变化：升级宿主时必须同步 HOST_NODE_RANGE_DSH_0_3_0_RC_4 常量',
  )
})

test('@types/node 主版本不低于宿主运行时的 24 线', () => {
  const declared = pkg.devDependencies?.['@types/node']
  assert.equal(typeof declared, 'string', '缺少 devDependencies["@types/node"]')
  const major = Number(/(\d+)/.exec(declared)?.[1])
  assert.ok(major >= 24, '@types/node 主版本必须 >= 24: ' + declared)
})

test('CI 与 Release 的 setup-node 都用 Node 24，与声明一致', () => {
  for (const rel of ['.github/workflows/ci.yml', '.github/workflows/release.yml']) {
    const doc = parse(readFileSync(join(root, rel), 'utf8'))
    const versions = []
    for (const job of Object.values(doc.jobs ?? {})) {
      for (const step of job.steps ?? []) {
        if (String(step.uses ?? '').startsWith('actions/setup-node')) {
          versions.push(String(step.with?.['node-version']))
        }
      }
    }
    assert.ok(versions.length > 0, rel + ' 缺少 actions/setup-node 步骤')
    for (const version of versions) {
      assert.equal(version, '24', rel + ' 的 node-version 必须是 24: ' + version)
    }
  }
})
