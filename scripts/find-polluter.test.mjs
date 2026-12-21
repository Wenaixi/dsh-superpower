/**
 * @wenaixi/dsh-superpower — find-polluter.sh 端到端契约（第 31 轮 #26）
 *
 * 旧脚本在污染预先存在时对每个用例只打 WARN 并 continue，最后仍无条件打印
 * 「all tests clean」并 exit 0：一个用例都没跑却给出假绿，排查时会被带偏。
 * 随包脚本会分发给用户，所以这里跑真实脚本钉住退出码与成功文案。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const script = join(root, 'skills', 'systematic-debugging', 'find-polluter.sh')

async function hasBash() {
  try {
    await exec('bash', ['--version'])
    return true
  } catch {
    return false
  }
}

test('find-polluter: 污染预先存在时不得报 all tests clean', async (t) => {
  if (!(await hasBash())) {
    t.skip('bash 不可用（Windows 需 Git Bash）')
    return
  }
  const dir = await mkdtemp(join(tmpdir(), 'sp-polluter-'))
  try {
    await mkdir(join(dir, 'tests'))
    await writeFile(join(dir, 'tests', 'a.test.ts'), '')
    await writeFile(join(dir, 'pollution.txt'), 'pre-existing')

    let result
    try {
      result = await exec('bash', [script, 'pollution.txt', 'tests/*.test.ts'], { cwd: dir })
    } catch (err) {
      result = err
    }

    assert.notEqual(result.code ?? 0, 0, '污染预先存在时脚本必须非零退出')
    assert.doesNotMatch(
      String(result.stdout ?? ''),
      /\[OK\] No polluter found/,
      '一个用例都没跑，不得打印成功结论',
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('find-polluter: 测试文件零匹配时不得报 all tests clean', async (t) => {
  if (!(await hasBash())) {
    t.skip('bash 不可用（Windows 需 Git Bash）')
    return
  }
  const dir = await mkdtemp(join(tmpdir(), 'sp-polluter-empty-'))
  try {
    await mkdir(join(dir, 'tests'))
    await writeFile(join(dir, 'tests', 'a.test.ts'), '')

    let result
    try {
      // 目录里只有一个 .test.ts，pattern 故意不匹配任何文件：一个用例都不会跑。
      result = await exec('bash', [script, 'pollution.txt', 'tests/*.nomatch.ts'], { cwd: dir })
    } catch (err) {
      result = err
    }

    assert.equal(result.code, 2, '零匹配必须用退出码 2 明确报错')
    assert.match(String(result.stdout ?? ''), /no test files matched/, '必须说明是零匹配')
    assert.doesNotMatch(
      String(result.stdout ?? ''),
      /\[OK\] No polluter found/,
      '一个用例都没跑，不得打印成功结论',
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
