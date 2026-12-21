/**
 * 发布包文件清单契约（S2-2）。
 *
 * 两类内容最容易在 files 白名单里被误删，而现有门禁都看不见：
 *   - skills/：verify.mjs 只读源码树的 skills/，删包不影响它；
 *   - src/：lib/*.js.map 的 sources 指向 ../src/*.ts，src/ 不在包里映射就无法解析。
 *
 * 两份 README 的相对链接同理：只要链接还在，目标文件就必须真的进 tarball，
 * 否则 npm / GitHub 直装用户点链接必 404。
 *
 * 断言直接对 npm pack --dry-run 的真实清单，而不是读 package.json 的 files 字段：
 * files 写对了却没进包（被 .npmignore 或规则覆盖）正是要抓的形态。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, posix } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EXPECTED_SKILL_COUNT } from '../lib/superpowers.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

/** 跑一次 pack 试运行，返回合并后的清单文本（npm 把 notice 写 stderr）。 */
let listingCache
function packListing() {
  if (listingCache !== undefined) return listingCache
  const res = spawnSync('npm', ['pack', '--dry-run', '--ignore-scripts'], {
    cwd: root,
    encoding: 'utf8',
    shell: process.platform === 'win32',
  })
  assert.equal(res.status, 0, 'npm pack --dry-run 失败: ' + (res.stderr ?? ''))
  listingCache = (res.stdout ?? '') + (res.stderr ?? '')
  return listingCache
}

/**
 * 把清单文本解析成条目名集合。
 * 条目行形如 `npm notice 45.4kB CHANGELOG.md` 或 `npm notice 70B cordis.patch.yml`；
 * 只认「大小 + 路径」的形状，表头与 Tarball Details 之类不会混进来。
 */
function packEntries(listing) {
  const entries = new Set()
  for (const line of listing.split('\n')) {
    const match = /^npm notice\s+\d+(?:\.\d+)?\s*[kMG]?B\s+(.+?)\s*$/.exec(line)
    if (match) entries.add(match[1])
  }
  return entries
}

/**
 * 抽出 Markdown 链接里的相对目标：去掉 `./` 前缀与 `#锚点`。
 * 外链（http:、mailto: 等带 scheme 的）与纯锚点不指向包内文件，忽略。
 */
function relativeLinkTargets(text) {
  const targets = new Set()
  for (const match of text.matchAll(/\]\(([^)\s]+)\)/g)) {
    let target = match[1]
    if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('#')) continue
    target = target.split('#')[0].replace(/^\.\//, '')
    if (target.length > 0) targets.add(target)
  }
  return [...targets]
}

test('两份 README 都在包里，且它们的全部相对链接目标都出现在 pack 清单里', () => {
  const entries = packEntries(packListing())
  const missing = []
  for (const readme of ['README.md', 'README.zh.md']) {
    if (!entries.has(readme)) {
      missing.push(readme + '（README 自身不在包里）')
      continue
    }
    const text = readFileSync(join(root, readme), 'utf8')
    for (const target of relativeLinkTargets(text)) {
      if (!entries.has(target)) missing.push(readme + ' -> ./' + target)
    }
  }
  assert.deepEqual(missing, [], '以下相对链接的目标不在 tarball 里: ' + missing.join(', '))
})

test('skills/ 下每个技能目录的 SKILL.md 都进了包，且数量等于 EXPECTED_SKILL_COUNT', () => {
  const entries = packEntries(packListing())
  const skillDirs = readdirSync(join(root, 'skills'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
  const packedSkillMd = [...entries].filter((entry) => /^skills\/[^/]+\/SKILL\.md$/.test(entry))

  assert.equal(
    packedSkillMd.length,
    EXPECTED_SKILL_COUNT,
    `包里 skills/*/SKILL.md 有 ${packedSkillMd.length} 个，应为 EXPECTED_SKILL_COUNT=${EXPECTED_SKILL_COUNT}`,
  )
  const missing = skillDirs.filter((dir) => !entries.has(`skills/${dir}/SKILL.md`))
  assert.deepEqual(missing, [], '以下技能目录的 SKILL.md 不在 tarball 里: ' + missing.join(', '))
})

test('lib/*.js.map 的 sources 相对 lib/ 解析后都必须在包里（files 必须含 src/）', () => {
  const entries = packEntries(packListing())
  const maps = readdirSync(join(root, 'lib')).filter((name) => name.endsWith('.js.map'))
  assert.ok(maps.length > 0, 'lib/ 下没有任何 .js.map，无从校验 source map')

  const missing = []
  for (const mapFile of maps) {
    const map = JSON.parse(readFileSync(join(root, 'lib', mapFile), 'utf8'))
    for (const source of map.sources ?? []) {
      // source 形如 ../src/catalog.ts：以 map 所在的 lib/ 为基准解析成包内路径
      const resolved = posix.normalize(posix.join('lib', source))
      if (!entries.has(resolved)) missing.push(`${mapFile}: ${source} -> ${resolved}`)
    }
  }
  assert.deepEqual(
    missing,
    [],
    '以下 source map 的源文件不在 tarball 里（映射无法解析）: ' + missing.join(', '),
  )
})
