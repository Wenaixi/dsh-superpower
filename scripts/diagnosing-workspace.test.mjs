/**
 * diagnosing-superpowers 的隐私工作区契约（发现 #15）。
 *
 * 该技能会把首条提示词、绝对路径与逐行证据写进 ~/.superpowers 下的工作区，
 * 而只有第 6 步导出的 bundle 副本会脱敏。多用户 POSIX 机器上默认 umask 会让
 * 同机他人读到会话原文，且材料长期留存。契约：目录 0700、文件 0600，
 * 交付报告时给出清理指引。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SkillContractChecker } from './lib/contract.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

test('diagnosing-superpowers SKILL.md 声明 0700/0600 与清理指引', async () => {
  const issues = await new SkillContractChecker(root).checkDiagnosingWorkspaceHygiene()
  assert.deepEqual(issues, [])
})

test('隐私工作区判定可失败：缺任一要素必须报红', () => {
  const issues = SkillContractChecker.diagnosingWorkspaceIssues('plain text with no hygiene')
  assert.ok(issues.length >= 4, '应同时报出 umask/0700/0600/ACL/清理等缺失项: ' + issues.join('; '))
})

test('隐私工作区判定接受完整的 Windows ACL 组合', () => {
  const text = [
    'icacls "$dir" /inheritance:r /grant:r "$USERNAME:(OI)(CI)F"',
    'Remove-Item -Recurse -Force "$dir"',
  ].join('\n')
  assert.deepEqual(SkillContractChecker.diagnosingWorkspaceIssues(text), [])
})

test('隐私工作区判定拒绝半套组合：只有 icacls 没有 /inheritance:r', () => {
  const issues = SkillContractChecker.diagnosingWorkspaceIssues(
    'icacls "$dir" /grant:r "$USERNAME:(OI)(CI)F"',
  )
  assert.ok(
    issues.some((issue) => issue.includes('/inheritance:r')),
    '缺少去继承必须报红: ' + issues.join('; '),
  )
})

test('隐私工作区判定拒绝半套组合：只有 chmod 没有 0700', () => {
  const issues = SkillContractChecker.diagnosingWorkspaceIssues('chmod 600 case.md')
  assert.ok(
    issues.some((issue) => issue.includes('0700')),
    '缺少目录 0700 必须报红: ' + issues.join('; '),
  )
})

test('SKILL.md 分 shell 给出 Windows ACL 加固与清理命令（#31）', () => {
  const text = readFileSync(join(root, 'skills/diagnosing-superpowers/SKILL.md'), 'utf8')
  assert.match(text, /PowerShell/, '必须点名 PowerShell 作为一段独立命令')
  // PowerShell 没有 $USERNAME 自动变量，必须走环境变量 ${env:USERNAME}（花括号不可省）
  assert.ok(
    text.includes('icacls $dir /inheritance:r /grant:r "${env:USERNAME}:(OI)(CI)F"'),
    'PowerShell 加固命令必须用 ${env:USERNAME}',
  )
  // POSIX shell（含 Git Bash）继承 Windows 环境变量，保留原写法并注明
  assert.ok(
    text.includes('icacls "$dir" /inheritance:r /grant:r "$USERNAME:(OI)(CI)F"'),
    'POSIX shell 加固命令必须保留 $USERNAME 写法',
  )
  assert.ok(text.includes('rm -rf ~/.superpowers/diagnosing-superpowers/<session-id>'), 'POSIX 清理命令缺失')
  assert.ok(text.includes('Remove-Item -Recurse -Force'), 'PowerShell 清理命令缺失')
})
