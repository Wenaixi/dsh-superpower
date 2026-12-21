/**
 * SkillDocument frontmatter 解析回归护栏：
 * 调用策略布尔归一与旧键拒绝、description_zh 回退、whenToUse/metadata 归一，
 * 以及 toCandidate / toDefinition 的契约映射。
 *
 * 现有真实技能资产不触发调用策略与旧键分支，因此由本文件直接喂真实 Markdown，
 * 守住这些容易在重构中被静默删掉的行为。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { dirname, join } from 'node:path'
import { SkillDocument } from '../lib/superpowers.js'

function buildFrontmatter(extra) {
  return `---\nname: policy-test\ndescription: "Superpower Skill: English description"\n${extra}\n---\nbody`
}

test('frontmatter 布尔归一：disable-model-invocation 与 user-invocable 的矩阵、缺省与非法值', () => {
  const truthy = ['true', '"true"', '"TRUE"', '"yes"', '"YES"', '"on"', '"ON"', '"1"', '1']
  const falsy = ['false', '"false"', '"FALSE"', '"no"', '"NO"', '"off"', '"OFF"', '"0"', '0']

  for (const value of truthy) {
    const doc = SkillDocument.fromString(buildFrontmatter(`disable-model-invocation: ${value}`))
    assert.equal(doc.invocation.modelInvocable, false, 'disable-model-invocation 真值 ' + value)
    assert.equal(doc.invocation.userInvocable, true, '两键独立：userInvocable 不应受连坐 ' + value)
  }
  for (const value of falsy) {
    const doc = SkillDocument.fromString(buildFrontmatter(`disable-model-invocation: ${value}`))
    assert.equal(doc.invocation.modelInvocable, true, 'disable-model-invocation 假值 ' + value)
    assert.equal(doc.invocation.userInvocable, true, 'disable-model-invocation 假值不连坐 user ' + value)
  }
  const modelDefault = SkillDocument.fromString(buildFrontmatter(''))
  assert.equal(modelDefault.invocation.modelInvocable, true, '缺省应可被模型调用')
  assert.equal(modelDefault.invocation.userInvocable, true, '缺省应可被用户调用')

  for (const value of falsy) {
    const doc = SkillDocument.fromString(buildFrontmatter(`user-invocable: ${value}`))
    assert.equal(doc.invocation.userInvocable, false, 'user-invocable 假值 ' + value)
    assert.equal(doc.invocation.modelInvocable, true, '两键独立：modelInvocable 不应受连坐 ' + value)
  }
  for (const value of truthy) {
    const doc = SkillDocument.fromString(buildFrontmatter(`user-invocable: ${value}`))
    assert.equal(doc.invocation.userInvocable, true, 'user-invocable 真值 ' + value)
    assert.equal(doc.invocation.modelInvocable, true, 'user-invocable 真值不连坐 model ' + value)
  }

  for (const key of ['disable-model-invocation', 'user-invocable']) {
    for (const invalid of ['"maybe"', 'null', '2', '{ a: 1 }']) {
      assert.throws(
        () => SkillDocument.fromString(buildFrontmatter(`${key}: ${invalid}`)),
        TypeError,
        `${key}: ${invalid} 必须抛 TypeError`,
      )
    }
  }
})

test('frontmatter 旧键一律拒绝：disableModelInvocation、modelInvocable、userInvocable', () => {
  const legacy = [
    ['disableModelInvocation', /disable-model-invocation/],
    ['modelInvocable', /disable-model-invocation/],
    ['userInvocable', /user-invocable/],
  ]
  for (const [key, canonical] of legacy) {
    for (const value of ['true', 'false', 'null', '""']) {
      const raw = buildFrontmatter(`${key}: ${value}`)
      assert.throws(() => SkillDocument.fromString(raw), /unsupported/, `${key}: ${value} 旧键必须拒绝`)
      assert.throws(() => SkillDocument.fromString(raw), canonical, `${key} 错误消息应提示新键名`)
    }
  }
})

test('description_zh 回退与 whenToUse/metadata 归一', () => {
  const fallbackRaw = buildFrontmatter('')
  const doc = SkillDocument.fromString(fallbackRaw)
  assert.equal(doc.description, 'Superpower Skill: English description')
  assert.equal(doc.descriptionZh, doc.description)
  assert.equal(doc.descriptionFor('zh'), doc.description)
  assert.equal(doc.descriptionFor('en'), doc.description)

  for (const value of ['""', '123', 'null']) {
    const d = SkillDocument.fromString(buildFrontmatter(`description_zh: ${value}`))
    assert.equal(d.descriptionZh, d.description, `description_zh: ${value} 应回退英文`)
  }

  const zhDoc = SkillDocument.fromString(
    buildFrontmatter('description_zh: 中文描述\nwhenToUse: 当需要做某件事\nmetadata: { owner: test, count: 2 }'),
    join('tmp', 'policy', 'SKILL.md'),
  )
  assert.equal(zhDoc.descriptionZh, '中文描述')
  assert.equal(zhDoc.descriptionFor('zh'), '中文描述')
  assert.equal(zhDoc.descriptionFor('en'), zhDoc.description)
  assert.equal(zhDoc.whenToUse, '当需要做某件事')
  assert.deepEqual(zhDoc.metadata, { owner: 'test', count: 2 })

  const metadata = { owner: 'test', count: 2 }
  for (const [rawValue, expected] of [
    ['metadata: { owner: test, count: 2 }', metadata],
    ['metadata: [1, 2]', undefined],
    ['metadata: text', undefined],
  ]) {
    const d = SkillDocument.fromString(buildFrontmatter(rawValue))
    assert.deepEqual(d.metadata, expected, rawValue)
    const candidate = d.toCandidate('probe', 10, 'zh')
    const definition = d.toDefinition('probe', 'zh')
    if (expected === undefined) {
      assert.equal(candidate.metadata, undefined, rawValue + ' candidate 不应含 metadata')
      assert.equal(definition.metadata, undefined, rawValue + ' definition 不应含 metadata')
    } else {
      assert.deepEqual(candidate.metadata, expected)
      assert.deepEqual(definition.metadata, expected)
    }
  }

  for (const raw of ['whenToUse: 当需要做某件事', 'whenToUse: ""', '']) {
    const d = SkillDocument.fromString(buildFrontmatter(raw))
    if (raw.startsWith('whenToUse: 当')) assert.equal(d.whenToUse, '当需要做某件事')
    else assert.equal(d.whenToUse, undefined, raw + ' 应归一为 undefined')
  }
})

test('toCandidate 与 toDefinition 映射调用策略、双语描述、定位与正文', () => {
  const filePath = join('tmp', 'policy', 'SKILL.md')
  const dir = dirname(filePath)
  const raw = [
    '---',
    'name: policy-test',
    'description: "Superpower Skill: English description"',
    'description_zh: 中文描述',
    'disable-model-invocation: yes',
    'user-invocable: no',
    'whenToUse: 当需要时',
    'metadata:',
    '  owner: test',
    '  count: 2',
    '---',
    '  body line  ',
    '',
  ].join('\n')
  const doc = SkillDocument.fromString(raw, filePath)
  assert.deepEqual(doc.invocation, { modelInvocable: false, userInvocable: false })
  assert.equal(doc.whenToUse, '当需要时')
  assert.deepEqual(doc.metadata, { owner: 'test', count: 2 })

  const candidateZh = doc.toCandidate('probe', 10, 'zh')
  assert.equal(candidateZh.name, 'policy-test')
  assert.equal(candidateZh.description, '中文描述')
  assert.equal(candidateZh.whenToUse, '当需要时')
  assert.deepEqual(candidateZh.invocation, { modelInvocable: false, userInvocable: false })
  assert.equal(candidateZh.source, 'bundled')
  assert.equal(candidateZh.provider, 'probe')
  assert.equal(candidateZh.rank, 10)
  assert.equal(candidateZh.path, doc.path)
  assert.deepEqual(candidateZh.locator, { path: doc.path, directory: dir })
  assert.deepEqual(candidateZh.resourceBase, { kind: 'directory', path: dir })
  assert.deepEqual(candidateZh.metadata, { owner: 'test', count: 2 })
  assert.equal('content' in candidateZh, false)

  const candidateEn = doc.toCandidate('probe', 10, 'en')
  const candidateDefault = doc.toCandidate('probe', 10)
  assert.equal(candidateEn.description, 'Superpower Skill: English description')
  assert.equal(candidateDefault.description, 'Superpower Skill: English description')

  const definitionZh = doc.toDefinition('probe', 'zh')
  assert.equal(definitionZh.name, 'policy-test')
  assert.equal(definitionZh.description, '中文描述')
  assert.equal(definitionZh.whenToUse, '当需要时')
  assert.deepEqual(definitionZh.invocation, { modelInvocable: false, userInvocable: false })
  assert.equal(definitionZh.source, 'bundled')
  assert.equal(definitionZh.provider, 'probe')
  assert.deepEqual(definitionZh.metadata, { owner: 'test', count: 2 })
  assert.equal(definitionZh.path, doc.path)
  assert.deepEqual(definitionZh.resourceBase, { kind: 'directory', path: dir })
  assert.equal(definitionZh.content, 'body line')
  assert.equal('rank' in definitionZh, false)

  const definitionEn = doc.toDefinition('probe', 'en')
  assert.equal(definitionEn.description, 'Superpower Skill: English description')
})
