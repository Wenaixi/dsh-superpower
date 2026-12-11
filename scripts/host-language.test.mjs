import test from 'node:test'
import assert from 'node:assert/strict'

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
