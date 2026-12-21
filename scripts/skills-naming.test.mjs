/**
 * 技能命名契约：DSH 的 skill 工具按裸名精确匹配，没有 provider 前缀语法。
 *
 * 技能正文里的祈使引用（REQUIRED SUB-SKILL / REQUIRED BACKGROUND / skill(name=...)）
 * 必须写裸技能名。带 `superpowers:` 前缀的写法在 DSH 上会解析到不存在的技能，
 * 模型照做就调用失败。唯一允许保留前缀的是明确说明「调用时不带前缀」的说明性文字。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const skillsDir = join(root, 'skills')

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)],
  )
}

const files = walk(skillsDir).filter(file => file.endsWith('.md'))
const skillNames = new Set(
  readdirSync(skillsDir, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name),
)

/**
 * 从一条 REQUIRED 行解析被引用的技能名。
 *
 * 标记词后按 or / and / 逗号分段；每段剥掉前导的引用动词
 * （load/use/read/invoke/understand）与 now、you must 之类的填充词，
 * 再取第一个 [a-z][a-z0-9-]* token。旧正则要求至少一个连字符，
 * 于是单词名（brainstorming）永远不被校验。
 *
 * 分段后的后续段常常只是说明文字（"Steps use checkbox ..."），其首个
 * token 不是技能引用；因此首段无条件校验，后续段只在以引用动词开头
 * 或首个 token 本身是已知技能名时才算引用。
 *
 * @param {string} line 待解析的一行
 * @param {Set<string>} knownNames 现有技能目录名
 * @returns {string[]} 该行引用的技能名
 */
function referencedSkillNames(line, knownNames) {
  const marker = /REQUIRED (?:SUB-SKILL|BACKGROUND)/.exec(line)
  if (!marker) return []
  const rest = line.slice(marker.index + marker[0].length).replace(/\*/g, '')
  const names = []
  rest.split(/\bor\b|\band\b|,/).forEach((segment, index) => {
    const explicit = /^\s*(?:now\s+)?(?:load|use|read|invoke|understand)\b/i.test(segment)
    const cleaned = segment.replace(
      /^(?:[\s:：>*_`-]|you\b|must\b|should\b|need\b|to\b|now\b|also\b|first\b|then\b|load\b|use\b|read\b|invoke\b|understand\b|the\b|this\b|skill\b)+/i,
      '',
    )
    const token = /\b[a-z][a-z0-9-]*/.exec(cleaned)
    if (!token) return
    if (index === 0 || explicit || knownNames.has(token[0])) names.push(token[0])
  })
  return names
}

test('skills/ 下不出现 provider 前缀写法（说明性标注除外）', () => {
  const offenders = []
  for (const file of files) {
    const lines = readFileSync(file, 'utf8').split(/\r?\n/)
    lines.forEach((line, index) => {
      if (!line.includes('superpowers:')) return
      // 允许的只有明确解释「DSH 没有前缀语法」的说明行
      if (/no provider prefix syntax|never `superpowers:/i.test(line)) return
      offenders.push(`${relative(root, file)}:${index + 1}: ${line.trim()}`)
    })
  }
  assert.deepEqual(offenders, [], '以下行仍把 superpowers: 前缀当作调用名:\n' + offenders.join('\n'))
})

test('技能正文不出现 provider 前缀的扁平技能名（如 elements-of-style:writing-clearly-and-concisely）', () => {
  const offenders = []
  // DSH 技能名是扁平目录名，没有 `provider:name` 语法；冒号前缀只可能来自其他宿主的引用。
  const providerRef = /[a-z][a-z0-9-]*:[a-z][a-z0-9-]*-[a-z0-9-]+/
  for (const file of files) {
    readFileSync(file, 'utf8').split(/\r?\n/).forEach((line, index) => {
      const match = providerRef.exec(line)
      if (match) offenders.push(`${relative(root, file)}:${index + 1}: ${match[0]}`)
    })
  }
  assert.deepEqual(offenders, [], '以下行使用了带 provider 前缀的技能名:\n' + offenders.join('\n'))
})

test('祈使行引用的技能名都存在于 skills/ 目录', () => {
  const missing = []
  for (const file of files) {
    const text = readFileSync(file, 'utf8')
    // 示例里的显式调用
    for (const match of text.matchAll(/skill\(name="([^"]+)"\)/g)) {
      if (!skillNames.has(match[1])) {
        missing.push(`${relative(root, file)}: skill(name="${match[1]}")`)
      }
    }
    // 强制要求行：按段解析出被引用的技能名（允许单词名）
    text.split(/\r?\n/).forEach((line, index) => {
      for (const name of referencedSkillNames(line, skillNames)) {
        if (!skillNames.has(name)) {
          missing.push(`${relative(root, file)}:${index + 1}: ${name}`)
        }
      }
    })
  }
  assert.deepEqual(missing, [], '以下引用不是 skills/ 下的技能:\n' + missing.join('\n'))
})

test('REQUIRED 行解析可失败：拼错的单词技能名必须报缺失', () => {
  // brainstorming 是单词名：旧正则要求连字符，正反两种写法都匹配不到。
  assert.deepEqual(referencedSkillNames('**REQUIRED SUB-SKILL:** brainstorming', skillNames), ['brainstorming'])
  assert.deepEqual(referencedSkillNames('**REQUIRED SUB-SKILL:** brainstoriming', skillNames), ['brainstoriming'])
  assert.equal(skillNames.has('brainstoriming'), false, '前置：拼错的名字确实不存在')
  // 说明性后续段的普通单词不得被误当成技能引用。
  assert.deepEqual(
    referencedSkillNames(
      'REQUIRED SUB-SKILL: Use subagent-driven-development (recommended) or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.',
      skillNames,
    ),
    ['subagent-driven-development', 'executing-plans'],
  )
})
