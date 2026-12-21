/**
 * @wenaixi/dsh-superpower — 客户端静态清单漂移校验器的可失败用例
 *
 * 临时仓库必须完整拷入事实源（skills/、src/client.js、lib/client.js、package.json）：
 * 缺 package.json 时包名占位符无法渲染，src 与 lib 天然不等，issues 永远非空，
 * 门禁退化成「缺文件就报错」，既证明不了内容漂移会被抓到，也证明不了无漂移时会通过。
 *
 * 三段式：
 *   1. 正对照：无漂移时必须零 issues；
 *   2. 产物漂移：lib/client.js 与渲染后的 src/client.js 不一致必须报红；
 *   3. 清单漂移：只改 skills/（磁盘多一个技能）同样必须报红。
 */

import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { assertClientManifest } from './lib/client-manifest.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const tempRoot = await mkdtemp(join(tmpdir(), 'dsh-client-manifest-'))

try {
  await cp(join(root, 'skills'), join(tempRoot, 'skills'), { recursive: true })
  await cp(join(root, 'package.json'), join(tempRoot, 'package.json'))
  await mkdir(join(tempRoot, 'src'), { recursive: true })
  await mkdir(join(tempRoot, 'lib'), { recursive: true })
  await cp(join(root, 'src', 'client.js'), join(tempRoot, 'src', 'client.js'))
  await cp(join(root, 'lib', 'client.js'), join(tempRoot, 'lib', 'client.js'))

  // 1. 正对照：无漂移必须零 issues，否则后面的漂移断言没有因果关系。
  const clean = await assertClientManifest(tempRoot)
  assert.deepEqual(clean.issues, [], clean.issues.join('\n'))

  // 2. 产物漂移：lib/client.js 多出一段注释，与渲染后的 src/client.js 不再逐字相等。
  const libSource = await readFile(join(tempRoot, 'lib', 'client.js'), 'utf8')
  await writeFile(join(tempRoot, 'lib', 'client.js'), libSource + '\n// 临时副本中的客户端漂移\n')
  const artifactDrift = await assertClientManifest(tempRoot)
  assert.ok(
    artifactDrift.issues.some((issue) => issue.includes('src/client.js') && issue.includes('lib/client.js')),
    artifactDrift.issues.join('\n'),
  )
  await writeFile(join(tempRoot, 'lib', 'client.js'), libSource)

  // 3. 清单漂移：只动 skills/，磁盘多出一个技能，内联 SKILL_CATALOG 必须被指认缺项。
  await mkdir(join(tempRoot, 'skills', 'zzz-drift-skill'), { recursive: true })
  await writeFile(
    join(tempRoot, 'skills', 'zzz-drift-skill', 'SKILL.md'),
    ['---', 'name: zzz-drift-skill', 'description: drift probe', 'description_zh: 漂移探针', '---', '', '# Drift probe', ''].join('\n'),
  )
  const catalogDrift = await assertClientManifest(tempRoot)
  assert.ok(
    catalogDrift.issues.some((issue) => issue.includes('zzz-drift-skill')),
    catalogDrift.issues.join('\n'),
  )
} finally {
  await rm(tempRoot, { recursive: true, force: true })
}

console.log('[client-manifest.test] clean tree passes; artifact and catalog drift are rejected')
