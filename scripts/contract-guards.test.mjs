/**
 * @wenaixi/dsh-superpower — 契约守卫专项测试（第 21 轮 #26 / #28）
 *
 * - #26：随包脚本在 git 里全是 100644，POSIX 上直接 exec 会 EACCES（#2040）。
 *        task-start / task-done 曾直接执行同级脚本，本仓门禁也从未检查过这一点。
 *        修复后 checkBundledShellScripts 必须静态点名未带 ${BASH:-bash} 前缀的调用。
 * - #28：extractLinkTargets 的反向引用写法要求尖括号成对闭合，
 *        [x](<path with spaces>) 永远抽不到，死链检查与孤儿判定都失明。
 *
 * 两个守卫都做可失败检验：直接喂入旧写法，必须报红。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SkillContractChecker } from './lib/contract.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

test('#26 同级脚本直接 exec 必须被静态守卫点名', () => {
  const direct = 'out=$("$sdd/task-brief" "$plan" "$n")'
  const violations = SkillContractChecker.unguardedSiblingExecs(direct)
  assert.equal(violations.length, 1, '直接 exec 未被识别')
  assert.equal(violations[0].call, '"$sdd/task-brief"')
  assert.equal(violations[0].line, 1)

  // 两种合格写法都不得误报
  assert.deepEqual(
    SkillContractChecker.unguardedSiblingExecs('out=$("${BASH:-bash}" "$sdd/task-brief" "$plan" "$n")'),
    [],
  )
  assert.deepEqual(
    SkillContractChecker.unguardedSiblingExecs('dir=$(bash "$sdd/sdd-workspace" "$plan")'),
    [],
  )
})

test('#26 随包脚本全部通过 shebang/行尾/同级 exec 守卫', () => {
  const contract = new SkillContractChecker(root)
  const results = contract.checkBundledShellScripts()
  assert.ok(results.length > 0, '守卫未扫描到任何脚本')
  for (const result of results) {
    assert.ok(result.ok, `${result.file}: ${result.error}`)
  }
})

test('#28 尖括号形式 [x](<path with spaces>) 必须被抽取', () => {
  const targets = SkillContractChecker.extractLinkTargets('见 [a](<references/foo bar.md>)。')
  assert.deepEqual(targets, ['references/foo bar.md'])
  // 普通形式与带 title 的形式保持原行为
  assert.deepEqual(SkillContractChecker.extractLinkTargets('[b](references/plain.md "标题")'), ['references/plain.md'])
})

test('#28 符号门禁的目标清单必须覆盖全仓而不是只有 skills/ 与文档', () => {
  const source = readFileSync(join(root, 'scripts/verify.mjs'), 'utf8')
  const call = /checkSymbols\(\[([\s\S]*?)\]\)/.exec(source)
  assert.ok(call, 'verify.mjs 缺少 checkSymbols 调用')
  const targets = [...call[1].matchAll(/'([^']+)'/g)].map((m) => m[1])
  // 段标题声称「全仓」扫描：代码目录、随包脚本、locale 与包清单都不能漏。
  for (const expected of [
    'skills',
    'src',
    'scripts',
    'locale',
    'package.json',
    'README.md',
    'CONTRIBUTING.md',
    'CHANGELOG.md',
    'docs',
  ]) {
    assert.ok(targets.includes(expected), `符号门禁漏扫 ${expected}（实际目标: ${targets.join(', ')}）`)
  }
})

test('checkResourceRefs 只认真实引用并按完整路径识别孤儿', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sp-refs-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const write = (rel, text) => {
    const full = join(dir, rel)
    mkdirSync(join(full, '..'), { recursive: true })
    writeFileSync(full, text)
  }
  write('skills/alpha/SKILL.md', [
    '---', 'name: alpha', 'description: alpha', '---',
    'See [real](references/real.md) and [note](note.md).',
    '正文只是提到 ghost.md，没有任何真实链接。',
  ].join('\n'))
  write('skills/alpha/references/real.md', '# real\n')
  write('skills/alpha/note.md', '# note\n')
  write('skills/alpha/ghost.md', '# ghost\n')
  write('skills/beta/SKILL.md', '---\nname: beta\ndescription: beta\n---\nbody\n')
  write('skills/beta/note.md', '# same basename different directory\n')

  const result = await new SkillContractChecker(dir).checkResourceRefs()
  assert.deepEqual(result.missing, [], '引用的真实文件都存在')
  assert.deepEqual(
    [...result.orphans].sort(),
    ['skills/alpha/ghost.md', 'skills/beta/note.md'],
    '只有未被真实引用的完整路径才是孤儿：正文提及与跨目录同名遮蔽不得放过',
  )
})

test('verify 的孤儿分支必须设置失败出口', () => {
  const source = readFileSync(join(root, 'scripts/verify.mjs'), 'utf8')
  const start = source.indexOf('for (const o of orphanFiles)')
  assert.ok(start >= 0, 'verify.mjs 缺少 orphanFiles 循环')
  const block = source.slice(start, start + 400)
  assert.match(block, /ok\s*=\s*false/, '孤儿分支必须设置 ok = false')
  assert.doesNotMatch(source, /WARN unreferenced/, '不得再把孤儿降级为 WARN')
})

test('assertGuardCanFail 调用真实守卫（异步自检不抛错）', async () => {
  const contract = new SkillContractChecker(root)
  await assert.doesNotReject(async () => {
    await contract.assertGuardCanFail()
  })
})

test('package.json 脚本不得吞掉失败并固定成功（C-F14）', () => {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  const offenders = Object.entries(pkg.scripts ?? {})
    .filter(([, command]) => /\|\|\s*(?:echo|true)\b/.test(String(command)))
    .map(([name]) => name)
  assert.deepEqual(offenders, [], '脚本用 || echo / || true 吞掉失败并固定返回成功: ' + offenders.join(', '))
})
