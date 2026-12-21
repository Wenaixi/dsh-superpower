/**
 * 变体 tarball 自检的契约测试。
 *
 * check-variant-tarball.mjs 是 CI 对真实 tarball 跑的那道闸，本文件用内存条目
 * 逐项验证它确实会红：包名、patch name、patch id、loader id、PACKAGE_NAME
 * 任何一处漂移都必须被点名，缺文件也不能静默通过。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { checkVariantEntries } from './check-variant-tarball.mjs'
import { packDestination } from './lib/pack-destination.mjs'

const exec = promisify(execFile)
const root = join(dirname(fileURLToPath(import.meta.url)), '..')

const TARGET = 'dsh-superpower'

/** 造一份最小但形态真实的 tarball 条目集，允许逐项改坏。 */
function entries({
  manifestName = TARGET,
  patchName = TARGET,
  patchId = 'superpowers',
  loaderId = TARGET,
  packageConstant = TARGET,
  drop = null,
} = {}) {
  const manifest = JSON.stringify({ name: manifestName, version: '1.0.0' })
  const patch = `- insert:\n    - id: ${patchId}\n      name: "${patchName}"\n`
  const client = [
    'window.__ModuleLoader__.load({',
    '  // 包名占位符，构建期替换。',
    `  id: '${loaderId}',`,
    '  factory: (require) => {',
    `    var PACKAGE_NAME = '${packageConstant}';`,
    '  },',
    '});',
    '',
  ].join('\n')
  const map = new Map([
    ['package/package.json', Buffer.from(manifest)],
    ['package/cordis.patch.yml', Buffer.from(patch)],
    ['package/lib/client.js', Buffer.from(client)],
  ])
  if (drop) map.delete(drop)
  return map
}

test('四处运行时寻址字段全部等于目标包名时通过', () => {
  assert.doesNotThrow(() => checkVariantEntries(entries(), TARGET, 'superpowers'))
})

test('package.json 的 name 漂移必须报红', () => {
  assert.throws(
    () => checkVariantEntries(entries({ manifestName: '@wenaixi/dsh-superpower' }), TARGET, 'superpowers'),
    /package\.json name/,
  )
})

test('cordis.patch.yml 的 name 漂移必须报红', () => {
  assert.throws(
    () => checkVariantEntries(entries({ patchName: '@wenaixi/dsh-superpower' }), TARGET, 'superpowers'),
    /cordis\.patch\.yml name/,
  )
})

test('cordis.patch.yml 的 id 被改成包名必须报红（它是配置寻址路径）', () => {
  assert.throws(
    () => checkVariantEntries(entries({ patchId: TARGET }), TARGET, 'superpowers'),
    /cordis\.patch\.yml id/,
  )
})

test('客户端 loader id 漂移必须报红', () => {
  assert.throws(
    () => checkVariantEntries(entries({ loaderId: '@wenaixi/dsh-superpower' }), TARGET, 'superpowers'),
    /loader id/,
  )
})

test('客户端 PACKAGE_NAME 漂移必须报红', () => {
  assert.throws(
    () => checkVariantEntries(entries({ packageConstant: '@wenaixi/dsh-superpower' }), TARGET, 'superpowers'),
    /PACKAGE_NAME/,
  )
})

test('tarball 缺文件时不得静默通过', () => {
  for (const file of ['package/package.json', 'package/cordis.patch.yml', 'package/lib/client.js']) {
    assert.throws(() => checkVariantEntries(entries({ drop: file }), TARGET, 'superpowers'), /缺少/)
  }
})

/**
 * #29：outDir 位于 os.tmpdir()，Windows 用户名带空格时 shell:true 会把
 * --pack-destination 拆成两段。这里把临时目录指到一个含空格的目录，
 * 真实跑一遍变体打包，tarball 必须仍然落在 outDir。
 *
 * 修复前（Node 只用空格拼接参数、不做转义）本用例在 Windows 上必然失败。
 * 被测修复只在 Windows 分支生效，所以必须在其他平台上跳过：Linux CI 上
 * 参数本来就作为单个 argv 传入，跑这条用例无论 Windows 分支对错都会绿。
 */
test('#29 临时目录含空格时变体打包仍落在 outDir', { skip: process.platform !== 'win32', timeout: 180000 }, async () => {
  const spaced = await mkdtemp(join(tmpdir(), 'sp pack space-'))
  try {
    const env = { ...process.env, TEMP: spaced, TMP: spaced, TMPDIR: spaced }
    const { stdout } = await exec(process.execPath, [join(root, 'scripts', 'pack-variant.mjs'), TARGET], {
      cwd: root,
      env,
      timeout: 170000,
    })
    const tarball = stdout.trim().split('\n').pop()
    assert.ok(tarball.startsWith(spaced), `tarball 应落在含空格的临时目录，实际 ${tarball}`)
    assert.ok(existsSync(tarball), 'tarball 未生成')
  } finally {
    await rm(spaced, { recursive: true, force: true }).catch(() => {})
  }
})

/**
 * #26：变体包必须先从 src 重建 Host 侧 lib/，再重建客户端产物。
 * files 白名单含 lib/，只跑 build-client 会把工作树里陈旧的 Host 代码打进变体包。
 *
 * 这里做结构断言而不是完整打包对比：真实打包耗时十余秒且要写临时目录，
 * 而「tsc 调用被删掉」正是唯一想拦的回归形态。行为面已人工做过可失败检验：
 * 在 src 加一处导出、不 build 直接 pack-variant，解包后的 lib 含该标记；
 * 注释掉 tsc 行再打包，标记消失。
 */
test('#26 变体打包先 tsc 重建 Host 产物，再重建客户端', () => {
  const script = readFileSync(join(root, 'scripts', 'pack-variant.mjs'), 'utf8')
  // 去掉整行注释：被注释掉的调用不算数
  const code = script
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n')
  const tsc = code.indexOf("'tsc'")
  const client = code.indexOf("'build-client.mjs'")
  assert.ok(tsc !== -1, 'pack-variant.mjs 必须调用 tsc 重建 Host 侧 lib/')
  assert.ok(client !== -1, 'pack-variant.mjs 必须调用 build-client.mjs')
  assert.ok(tsc < client, 'tsc 必须在 build-client 之前执行')
})

/**
 * 纯函数覆盖：不依赖 npm、不依赖平台，直接把两个分支的形状钉死。
 * 删掉 Windows 的加引号逻辑时，第一条断言立刻变红。
 */
test('#29 pack destination：Windows 加引号，POSIX 原样', () => {
  assert.equal(packDestination('C:\\Users\\a b\\AppData\\Local\\Temp\\out', 'win32'), '"C:\\Users\\a b\\AppData\\Local\\Temp\\out"')
  assert.equal(packDestination('/tmp/a b/out', 'linux'), '/tmp/a b/out')
  assert.equal(packDestination('/tmp/a b/out', 'darwin'), '/tmp/a b/out')
})
