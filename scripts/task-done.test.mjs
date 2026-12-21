/**
 * @wenaixi/dsh-superpower — task-done 脚本端到端契约
 *
 * 背景：脚本头承诺「退出码即测试命令退出码」，且命令成功时必须把任务写进 ledger、
 * 失败时什么都不记。旧实现在 `set -euo pipefail` 下用 `last=$(grep ... | tail -n 1)`
 * 取摘要：测试命令成功但日志为空时 grep 退出 1，脚本当场中止，ledger 永不写入。
 * 本用例用临时 git 仓库跑真实脚本，覆盖两条路径：
 *   - 成功且无输出：退出码 0，仍有 Task 记录；
 *   - 失败（exit 7）：退出码原样透传，ledger 绝不出现该任务的 complete 行。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const script = join(root, 'skills', 'executing-plans', 'scripts', 'task-done')
const briefScript = join(root, 'skills', 'subagent-driven-development', 'scripts', 'task-brief')

async function hasBash() {
  try {
    await exec('bash', ['--version'])
    return true
  } catch {
    return false
  }
}

test('task-done: 成功记录任务、失败透传退出码且不写 ledger', async (t) => {
  if (!(await hasBash())) {
    t.skip('bash 不可用（Windows 需 Git Bash）')
    return
  }
  const repo = await mkdtemp(join(tmpdir(), 'sp-taskdone-'))
  try {
    await exec('git', ['init', '-q'], { cwd: repo })
    await exec('git', ['config', 'user.email', 'test@example.com'], { cwd: repo })
    await exec('git', ['config', 'user.name', 'test'], { cwd: repo })
    await writeFile(join(repo, 'plan.md'), '# plan\n')
    await exec('git', ['add', '.'], { cwd: repo })
    await exec('git', ['commit', '-qm', 'init'], { cwd: repo })
    const base = (await exec('git', ['rev-parse', 'HEAD'], { cwd: repo })).stdout.trim()

    // 成功路径：`true` 成功且不产生任何输出（旧实现会在这里因 grep 退出 1 而中止）。
    // doesNotReject 即显式断言退出码为 0。
    await assert.doesNotReject(
      exec('bash', [script, 'plan.md', '1', base, '--', 'true'], { cwd: repo }),
      '成功的测试命令必须让脚本以退出码 0 结束',
    )

    const ledgerPath = join(repo, '.superpowers', 'sdd', 'plan', 'progress.md')
    const ledger = await readFile(ledgerPath, 'utf8')
    assert.match(ledger, /Task 1: complete/, 'ledger 未记录已完成任务')
    assert.match(ledger, /\(no output\)/, '空输出未用占位符摘要')

    // 失败路径：测试命令 exit 7。脚本必须原样透传 7，且任务 2 不得被记为完成。
    await assert.rejects(
      exec('bash', [script, 'plan.md', '2', base, '--', 'bash', '-c', 'echo boom; exit 7'], { cwd: repo }),
      (err) => {
        assert.equal(err.code, 7, '必须原样透传测试命令的退出码')
        assert.match(err.stdout, /boom/, '失败命令的输出仍要打印')
        assert.match(err.stderr, /NOT recorded/, '失败时必须明确告知未记录')
        return true
      },
    )
    const afterFailure = await readFile(ledgerPath, 'utf8')
    assert.doesNotMatch(afterFailure, /Task 2: complete/, '失败的测试命令绝不能把任务记为完成')
  } finally {
    await rm(repo, { recursive: true, force: true })
  }
})

test('task-done/task-brief: 非数字任务号在拼路径前被拒绝', async (t) => {
  if (!(await hasBash())) {
    t.skip('bash 不可用（Windows 需 Git Bash）')
    return
  }
  const repo = await mkdtemp(join(tmpdir(), 'sp-tasknum-'))
  try {
    await exec('git', ['init', '-q'], { cwd: repo })
    await exec('git', ['config', 'user.email', 'test@example.com'], { cwd: repo })
    await exec('git', ['config', 'user.name', 'test'], { cwd: repo })
    await writeFile(join(repo, 'plan.md'), '# plan\n\n## Task 1: demo\n\nbody\n')
    await exec('git', ['add', '.'], { cwd: repo })
    await exec('git', ['commit', '-qm', 'init'], { cwd: repo })
    const base = (await exec('git', ['rev-parse', 'HEAD'], { cwd: repo })).stdout.trim()

    const rejectsBadNumber = (err) => {
      assert.equal(err.code, 2, '非数字任务号必须以 2 退出')
      assert.match(err.stderr, /bad task number/, '必须说明拒绝原因')
      return true
    }
    await assert.rejects(
      exec('bash', [script, 'plan.md', '../escape', base, '--', 'true'], { cwd: repo }),
      rejectsBadNumber,
    )
    await assert.rejects(
      exec('bash', [briefScript, 'plan.md', '../escape'], { cwd: repo }),
      rejectsBadNumber,
    )
    assert.equal(existsSync(join(repo, '.superpowers')), false, '被拒绝的任务号不得创建工作区')

    // 正常数字仍工作：brief 落到 plan 自己的工作区。
    await exec('bash', [briefScript, 'plan.md', '1'], { cwd: repo })
    const brief = await readFile(join(repo, '.superpowers', 'sdd', 'plan', 'task-1-brief.md'), 'utf8')
    assert.match(brief, /Task 1/)
  } finally {
    await rm(repo, { recursive: true, force: true })
  }
})
