import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SyncEngine } from './lib/sync-engine.mjs'

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'sync-engine-test-'))
  const upstream = join(root, 'upstream')
  const local = join(root, 'local')
  await mkdir(upstream, { recursive: true })
  await mkdir(local, { recursive: true })
  const body = ['---', 'name: demo', 'description: demo', '---', '', '# Demo', '', '```sh', 'echo upstream', '```', ''].join('\n')
  const changed = body.replace('echo upstream', 'echo local')
  await writeFile(join(upstream, 'demo.md'), body)
  await writeFile(join(local, 'demo.md'), changed)
  return { root, upstream, local }
}

test('reviewDeep returns diagnostics without writing to console by default', async () => {
  const f = await fixture()
  try {
    const engine = new SyncEngine(f.upstream, f.local)
    const originalLog = console.log
    const output = []
    console.log = (...args) => output.push(args.join(' '))
    try {
      const result = await engine.reviewDeep()
      assert.equal(output.length, 0)
      assert.equal(result.ok, false, '未豁免的代码块内容差异必须失败')
      assert.ok(result.fails >= 1, '未豁免块差异必须计入 fails')
      assert.ok(
        result.diagnostics.some((line) => line.includes('FAIL [块内容]') && line.includes('demo.md')),
        '诊断必须指向 demo.md 的未豁免块内容差异: ' + result.diagnostics.join('\n'),
      )
    } finally {
      console.log = originalLog
    }
  } finally {
    await rm(f.root, { recursive: true, force: true })
  }
})

test('reviewDeep reports zero notes when both trees are identical', async () => {
  const f = await fixture()
  try {
    // 把上游原样拷到本地：两树逐字节相同，不应产生任何诊断。
    await writeFile(join(f.local, 'demo.md'), await readFile(join(f.upstream, 'demo.md')))
    const engine = new SyncEngine(f.upstream, f.local)
    const originalLog = console.log
    console.log = () => {}
    try {
      const result = await engine.reviewDeep()
      assert.deepEqual(result.notes, [])
      assert.equal(result.ok, true)
    } finally {
      console.log = originalLog
    }
  } finally {
    await rm(f.root, { recursive: true, force: true })
  }
})

test('reviewFences returns structured differences for callers to report', async () => {
  const f = await fixture()
  try {
    const engine = new SyncEngine(f.upstream, f.local)
    const result = await engine.reviewFences(['demo.md'])
    assert.equal(result.ok, false, '存在块差异时 fences 必须 ok:false')
    assert.equal(result.files.length, 1)
    assert.equal(result.files[0].blocks.length, 1)
    assert.equal(result.files[0].blocks[0].upstream, 'echo upstream')
    assert.equal(result.files[0].blocks[0].local, 'echo local')

    await writeFile(join(f.local, 'demo.md'), await readFile(join(f.upstream, 'demo.md')))
    const same = await engine.reviewFences(['demo.md'])
    assert.equal(same.ok, true, '两树相同应当 ok:true')
    assert.equal(same.files[0].blocks.length, 0)
  } finally {
    await rm(f.root, { recursive: true, force: true })
  }
})

test('reviewDeep 的合法本地化豁免不被收紧（纯注释差异与 CJK dot 块仍通过）', async () => {
  const root = await mkdtemp(join(tmpdir(), 'sync-engine-exempt-'))
  const upstream = join(root, 'upstream')
  const local = join(root, 'local')
  try {
    await mkdir(upstream, { recursive: true })
    await mkdir(local, { recursive: true })
    const up = ['---', 'name: exempt-demo', 'description: demo', '---', '', '# Demo', '',
      '```sh', '  # upstream comment', 'echo same', '```', '', '```dot', 'A -> B', '```', ''].join('\n')
    const lo = ['---', 'name: exempt-demo', 'description: demo', '---', '', '# Demo', '',
      '```sh', '  # 本地化注释', 'echo same', '```', '', '```dot', '节点甲 -> 节点乙', '```', ''].join('\n')
    await writeFile(join(upstream, 'demo.md'), up)
    await writeFile(join(local, 'demo.md'), lo)
    const result = await new SyncEngine(upstream, local).reviewDeep()
    assert.equal(result.ok, true, '纯注释差异与 CJK dot 块差异属于显式豁免: ' + result.diagnostics.join('\n'))
    assert.equal(result.fails, 0)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('reviewTokens 对缺失本地文件与仅正文出现的 token 均失败', async () => {
  const root = await mkdtemp(join(tmpdir(), 'sync-engine-tokens-'))
  const upstream = join(root, 'upstream')
  const local = join(root, 'local')
  try {
    await mkdir(upstream, { recursive: true })
    await mkdir(local, { recursive: true })
    const fenced = '# A\n\n```sh\necho upstream\n```\n'
    await writeFile(join(upstream, 'a.md'), fenced)
    await writeFile(join(upstream, 'b.md'), fenced)
    // 本地 a.md 把命令移到围栏外正文；b.md 完全缺失。
    await writeFile(join(local, 'a.md'), '# A\n\n正文提到 echo upstream，但不在代码块里。\n')
    const result = await new SyncEngine(upstream, local).reviewTokens()
    assert.equal(result.ok, false, '缺失本地文件与正文假 token 都必须失败')
    assert.ok(result.issues.some((i) => i.includes('b.md') && i.includes('缺失')), '必须点名缺失的 b.md: ' + result.issues.join('\n'))
    assert.ok(result.issues.some((i) => i.includes('a.md') && i.includes('echo')), '必须点名 a.md 围栏内缺失的 echo: ' + result.issues.join('\n'))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('review-sync all 遇到未豁免块差异不得打印 PASS 或退出 0', async () => {
  const workRoot = await mkdtemp(join(tmpdir(), 'sync-engine-cli-'))
  const upstream = join(workRoot, 'upstream')
  try {
    await mkdir(upstream, { recursive: true })
    await mkdir(join(workRoot, 'skills'), { recursive: true })
    await writeFile(join(upstream, 'demo.md'), '# Demo\n\n```sh\necho upstream\n```\n')
    await writeFile(join(workRoot, 'skills', 'demo.md'), '# Demo\n\n```sh\necho local\n```\n')
    const script = join(process.cwd(), 'scripts', 'review-sync.mjs')
    const run = spawnSync(process.execPath, [script, 'all'], {
      cwd: workRoot,
      encoding: 'utf8',
      env: { ...process.env, SP_UPSTREAM: upstream },
      timeout: 30000,
    })
    const out = (run.stdout || '') + (run.stderr || '')
    assert.equal(run.status, 1, '未豁免块差异下 all 必须 exit 1\n' + out)
    assert.ok(!out.includes('全部通过 -> PASS'), '不得打印 PASS\n' + out)
  } finally {
    await rm(workRoot, { recursive: true, force: true })
  }
})
