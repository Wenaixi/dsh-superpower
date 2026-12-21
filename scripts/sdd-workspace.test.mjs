/**
 * @wenaixi/dsh-superpower — sdd-workspace 路径安全契约
 *
 * 背景：sdd-workspace 是 SDD 全部写入（brief、日志、ledger）的唯一真源，
 * 却只拼路径、从不校验物理位置。仓库里被提交的 .superpowers/sdd/<slug>
 * 符号链接会把写入引到仓库之外，收尾的 rm -rf 也可能清理外部目录。
 * 本套用例在临时 git 仓库里：
 *   - 把工作区目录换成指向仓外目录的符号链接：脚本必须非零退出，
 *     且仓外目录里不出现 plan-path（无法建链接的环境显示 skipped，而不是假绿）；
 *   - 正常仓库：脚本必须打印仓内工作区路径并写入 plan-path；
 *   - 用普通目录直接覆盖包含判定：仓外目录必须被拒绝，无需真的创建链接。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rmdir, rm, stat, symlink, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const script = join(root, 'skills', 'subagent-driven-development', 'scripts', 'sdd-workspace')

async function hasBash() {
  try {
    await exec('bash', ['--version'])
    return true
  } catch {
    return false
  }
}

/** 建一个带 plan.md 的临时 git 仓库。 */
async function makeRepo() {
  const repo = await mkdtemp(join(tmpdir(), 'sp-sddws-'))
  await exec('git', ['init', '-q'], { cwd: repo })
  await writeFile(join(repo, 'plan.md'), '# plan\n')
  return repo
}

test('sdd-workspace: 符号链接工作区被拒绝', async (t) => {
  if (!(await hasBash())) {
    t.skip('bash 不可用（Windows 需 Git Bash）')
    return
  }
  const repo = await makeRepo()
  const outside = await mkdtemp(join(tmpdir(), 'sp-sddws-out-'))
  try {
    // 仓内工作区目录是指向仓外的符号链接（POSIX symlink / Windows junction）。
    await mkdir(join(repo, '.superpowers', 'sdd'), { recursive: true })
    const linked = join(repo, '.superpowers', 'sdd', 'plan')
    try {
      await symlink(outside, linked, process.platform === 'win32' ? 'junction' : 'dir')
    } catch {
      // 首要目的是防「仓内被提交的链接把写入和收尾 rm -rf 引到仓外」。
      // 建不出链接就无从验证，必须显示 skipped：曾经只打 diagnostic，
      // 用例照样报告 pass，覆盖悄悄消失。
      t.skip('当前环境无法创建目录符号链接')
      return
    }

    await assert.rejects(
      exec('bash', [script, 'plan.md'], { cwd: repo }),
      (err) => {
        assert.notEqual(err.code, 0, '符号链接工作区必须被拒绝')
        assert.match(err.stderr, /symlink|escapes/i)
        return true
      },
    )
    await assert.rejects(
      stat(join(outside, 'plan-path')),
      '仓外目录绝不能出现 plan-path',
    )
    // 只删链接本身，不动仓外目录内容：POSIX 用 unlink，Windows junction 用 rmdir。
    if (process.platform === 'win32') await rmdir(linked)
    else await unlink(linked)
  } finally {
    await rm(repo, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  }
})

test('sdd-workspace: 正常仓库落在仓内', async (t) => {
  if (!(await hasBash())) {
    t.skip('bash 不可用（Windows 需 Git Bash）')
    return
  }
  const repo = await makeRepo()
  try {
    const { stdout } = await exec('bash', [script, 'plan.md'], { cwd: repo })
    assert.match(stdout.trim(), /\.superpowers[/\\]sdd[/\\]plan$/, `工作区路径应在仓内: ${stdout}`)
    const marker = await readFile(join(repo, '.superpowers', 'sdd', 'plan', 'plan-path'), 'utf8')
    // Windows 上 git 给盘符路径、pwd -P 给 /c/...，标记可能是绝对写法；只要求指向该计划。
    assert.ok(marker.trim().endsWith('plan.md'), `plan-path 应指向 plan.md: ${marker}`)
  } finally {
    await rm(repo, { recursive: true, force: true })
  }
})

test('sdd-workspace: 包含判定对仓外目录必须拒绝（普通目录即可复现）', async (t) => {
  if (!(await hasBash())) {
    t.skip('bash 不可用（Windows 需 Git Bash）')
    return
  }
  const repo = await mkdtemp(join(tmpdir(), 'sp-sddws-root-'))
  const outside = await mkdtemp(join(tmpdir(), 'sp-sddws-away-'))
  const sibling = repo + '-sibling'
  try {
    const inside = join(repo, '.superpowers', 'sdd', 'plan')
    await mkdir(inside, { recursive: true })
    await exec('bash', [script, '--check-containment', repo, inside])

    await assert.rejects(
      exec('bash', [script, '--check-containment', repo, outside]),
      (err) => {
        assert.notEqual(err.code, 0, '仓外目录必须被拒绝')
        assert.match(err.stderr, /escapes/i)
        return true
      },
    )

    // 前缀相同的兄弟目录不是仓内：字符串前缀判定会错误放行它。
    await mkdir(join(sibling, '.superpowers', 'sdd', 'plan'), { recursive: true })
    await assert.rejects(
      exec('bash', [script, '--check-containment', repo, join(sibling, '.superpowers', 'sdd', 'plan')]),
      (err) => {
        assert.match(err.stderr, /escapes/i)
        return true
      },
    )
  } finally {
    await rm(repo, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
    await rm(sibling, { recursive: true, force: true })
  }
})
