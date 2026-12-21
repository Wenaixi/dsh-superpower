import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

/**
 * 从 src/client.js 的 CJS factory 里取出浏览器侧的纯函数（不跑 DOM）。
 */
async function loadClientExports() {
  let bundleSpec = null
  const code = await readFile(join(root, 'src', 'client.js'), 'utf8')
  vm.runInNewContext(code, {
    window: { __ModuleLoader__: { load: (spec) => { bundleSpec = spec } } },
    console,
  })
  const mockRequire = (id) => (id === 'react' ? { createElement: () => ({}) } : {})
  return bundleSpec.factory(mockRequire)
}

/**
 * hostLanguage() 在 settings 服务缺失/异常时的行为契约。
 *
 * 该函数靠 ctx.get('settings') 的可选读取工作（cordis get 对缺失服务返回
 * undefined 而非抛错），因此：settings 缺失时必须回退 undefined 而不是崩；
 * describe() 自身抛错时也必须回退，不能把异常泄漏到 skill list 调用链。
 */
test('settings 缺失时回退 undefined 且不抛错', async () => {
  const { hostLanguageFrom } = await import('../lib/superpowers.js')
  const ctx = { get: () => undefined }
  assert.equal(hostLanguageFrom(ctx), undefined)
})

test('describe() 抛错时回退 undefined 且不抛错', async () => {
  const { hostLanguageFrom } = await import('../lib/superpowers.js')
  const ctx = {
    get: () => ({ describe: () => { throw new Error('settings backend broken') } }),
  }
  assert.equal(hostLanguageFrom(ctx), undefined)
})

test('locale 条目 preference 为 en 时返回 en', async () => {
  const { hostLanguageFrom } = await import('../lib/superpowers.js')
  const ctx = {
    get: () => ({ describe: () => [{ ns: 'locale', value: { preference: 'en' } }] }),
  }
  assert.equal(hostLanguageFrom(ctx), 'en')
})

test('locale 条目 preference 为 zh 时返回 zh', async () => {
  const { hostLanguageFrom } = await import('../lib/superpowers.js')
  const ctx = {
    get: () => ({ describe: () => [{ ns: 'locale', value: { preference: 'zh' } }] }),
  }
  assert.equal(hostLanguageFrom(ctx), 'zh')
})

test('preference 缺省或非法时回退 undefined', async () => {
  const { hostLanguageFrom } = await import('../lib/superpowers.js')
  const ctx = {
    get: () => ({ describe: () => [{ ns: 'locale', value: {} }] }),
  }
  assert.equal(hostLanguageFrom(ctx), undefined)
})

/**
 * 宿主支持 8 种界面语言（zh/en/ja/de/es/fr/ru/pt，见 dsh-client-locale/lib/types/locales）。
 * 无 stored preference 时宿主按 navigator 匹配、最终回退英文。插件只有 zh/en 两套描述，
 * 因此：zh 前缀 -> zh；其余语言（含 en 前缀与德语等）-> 宿主默认英文。
 * 旧实现只认 'en'/'zh' 字面量，de-DE / ja / fr / zh-Hans 全部落到 undefined，
 * 最终被 catalog 回退成中文，与「跟随宿主」的承诺相反。
 */
test('de-DE 归一化为宿主默认英文，而不是回退中文', async () => {
  const { hostLanguageFrom } = await import('../lib/superpowers.js')
  const ctx = { get: () => ({ describe: () => [{ ns: 'locale', value: { preference: 'de-DE' } }] }) }
  assert.equal(hostLanguageFrom(ctx), 'en')
})

test('宿主其余语言 ja/fr/es/ru/pt 均归一化为英文', async () => {
  const { hostLanguageFrom } = await import('../lib/superpowers.js')
  for (const preference of ['ja', 'fr', 'es', 'ru', 'pt', 'pt-BR']) {
    const ctx = { get: () => ({ describe: () => [{ ns: 'locale', value: { preference } }] }) }
    assert.equal(hostLanguageFrom(ctx), 'en', preference + ' 应归一化为 en')
  }
})

test('zh 方言前缀（zh-Hans / zh_CN）归一化为 zh', async () => {
  const { hostLanguageFrom } = await import('../lib/superpowers.js')
  for (const preference of ['zh-Hans', 'zh_CN', 'zh-Hant-TW']) {
    const ctx = { get: () => ({ describe: () => [{ ns: 'locale', value: { preference } }] }) }
    assert.equal(hostLanguageFrom(ctx), 'zh', preference + ' 应归一化为 zh')
  }
})

test('en 方言前缀（en-US / en_GB）归一化为 en', async () => {
  const { hostLanguageFrom } = await import('../lib/superpowers.js')
  for (const preference of ['en-US', 'en_GB']) {
    const ctx = { get: () => ({ describe: () => [{ ns: 'locale', value: { preference } }] }) }
    assert.equal(hostLanguageFrom(ctx), 'en', preference + ' 应归一化为 en')
  }
})

/**
 * 浏览器侧与 Host 侧必须用同一套归一规则：面板预览（hostActive）与模型实际
 * 拿到的技能描述若结论相反，ja/de/fr 等宿主语言下「跟随宿主」的提示就会撒谎。
 * 同一输入分别喂给两侧纯函数交叉核对。
 */
test('浏览器侧 normalizeHostLanguage 与 Host 侧归一结论一致', async () => {
  const { normalizeHostLanguage } = await loadClientExports()
  assert.equal(typeof normalizeHostLanguage, 'function', 'client.js 未导出 normalizeHostLanguage')
  const { hostLanguageFrom } = await import('../lib/superpowers.js')
  const ctxFor = (preference) => ({ get: () => ({ describe: () => [{ ns: 'locale', value: { preference } }] }) })

  const cases = [
    ['en-US', 'en'],
    ['ja', 'en'],
    ['zh-CN', 'zh'],
    ['de-DE', 'en'],
    ['ZH_hans', 'zh'],
    ['fr', 'en'],
  ]
  for (const [preference, expected] of cases) {
    assert.equal(normalizeHostLanguage(preference), expected, 'client: ' + preference)
    assert.equal(hostLanguageFrom(ctxFor(preference)), expected, 'host: ' + preference)
  }

  // 未设置：Host 返回 undefined 交给 catalog 按 FALLBACK_LOCALE(en) 兜底；
  // 浏览器侧同样兜底 en，两侧不得再折叠成 zh。
  assert.equal(hostLanguageFrom({ get: () => ({ describe: () => [{ ns: 'locale', value: {} }] }) }), undefined)
  assert.equal(normalizeHostLanguage(undefined), 'en')
})

/**
 * 构造只覆盖 hostLanguage 链路的 Provider 夹具：真实 apply 捕获 Provider 工厂，
 * settings 由可变引用注入，describe 次数可观测，不依赖任何事件派发。
 */
async function createLanguageHarness(initialSettings) {
  const base = await mkdtemp(join(tmpdir(), 'sp-host-lang-'))
  await mkdir(join(base, 'brainstorming'))
  await writeFile(
    join(base, 'brainstorming', 'SKILL.md'),
    '---\nname: brainstorming\ndescription: "Superpower Skill: English description"\ndescription_zh: 中文描述\n---\nbody',
  )
  const state = { settings: initialSettings }
  let factory = null
  const ctx = {
    get: (name) => (name === 'settings' ? state.settings : undefined),
    inject: (_names, cb) => cb({ get: ctx.get, effect: (fn) => fn() }),
    effect: (fn) => fn(),
    on: () => () => {},
    logger: { info() {}, warn() {}, debug() {}, error() {} },
    fiber: {},
    skills: {
      registerProvider: (fn) => {
        factory = fn
        return () => {}
      },
    },
  }
  const { apply } = await import('../lib/superpowers.js')
  apply(ctx, { providerName: 'probe', skillDir: base, disabled: {}, language: undefined })
  assert.equal(typeof factory, 'function', 'apply 未注册 provider 工厂')
  const provider = factory({ signal: new AbortController().signal, invalidate() {} })
  return { base, state, provider }
}

test('Provider 语言缓存：settings 晚到后无需事件，下一次 list 自动恢复中文', async () => {
  const { base, state, provider } = await createLanguageHarness(undefined)
  try {
    const first = await provider.list({})
    assert.equal(first[0]?.description, 'Superpower Skill: English description')
    assert.equal(provider.hostLanguage(), undefined)

    state.settings = { describe: () => [{ ns: 'locale', value: { preference: 'zh-CN' } }] }
    const second = await provider.list({})
    assert.equal(second[0]?.description, '中文描述')
    assert.equal(provider.hostLanguage(), 'zh')
  } finally {
    await rm(base, { recursive: true, force: true }).catch(() => {})
  }
})

test('Provider 语言缓存：describe 首次抛错、第二次恢复后自动重算中文', async () => {
  let describeCalls = 0
  const settings = {
    describe: () => {
      describeCalls += 1
      if (describeCalls === 1) throw new Error('transient settings describe failure')
      return [{ ns: 'locale', value: { preference: 'zh-CN' } }]
    },
  }
  const { base, provider } = await createLanguageHarness(settings)
  try {
    const first = await provider.list({})
    assert.equal(first[0]?.description, 'Superpower Skill: English description')
    assert.equal(describeCalls, 1)

    const second = await provider.list({})
    assert.equal(second[0]?.description, '中文描述')
    assert.equal(describeCalls, 2)
    assert.equal(provider.hostLanguage(), 'zh')
  } finally {
    await rm(base, { recursive: true, force: true }).catch(() => {})
  }
})

test('Provider 语言缓存：settings 可读且无偏好时稳定 undefined 仍缓存，不每轮重调 describe()', async () => {
  let describeCalls = 0
  const settings = {
    describe: () => {
      describeCalls += 1
      return [{ ns: 'locale', value: {} }]
    },
  }
  const { base, provider } = await createLanguageHarness(settings)
  try {
    const first = await provider.list({})
    const second = await provider.list({})
    assert.equal(first[0]?.description, 'Superpower Skill: English description')
    assert.equal(second[0]?.description, 'Superpower Skill: English description')
    assert.equal(describeCalls, 1)
    assert.equal(provider.hostLanguage(), undefined)

    provider.invalidate()
    const third = await provider.list({})
    assert.equal(third[0]?.description, 'Superpower Skill: English description')
    assert.equal(describeCalls, 2, 'invalidate() 后应重新探测一次')
  } finally {
    await rm(base, { recursive: true, force: true }).catch(() => {})
  }
})
