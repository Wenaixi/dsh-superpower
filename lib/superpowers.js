/**
 * @wenaixi/dsh-superpower — DSH 移植版 Superpowers
 *
 * 将 obra/superpowers 的 15 个 skill 以 DSH 原生 SkillProvider 形式暴露，
 * 通过 ctx.skills.registerProvider 注入全局层，同层内 rank 10 最小、优先级最高：
 * 小于同层的 dsh-skill-filesystem 项目/用户根（100–500）与官方 bundled（600）。
 * 跨层同名时 rank 不参与裁决，由最近层直接胜出（官方 SkillRegistry 语义）。
 */
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Schema from '@deepseek-ai/schemastery';
import { SkillCatalog } from './catalog.js';
import { SkillDocument } from './document.js';
import { readSwitches, } from './switches.js';
// 具名导出深度模块，为验证治理与测试表面提供统一深度接口
export { SkillCatalog, EXPECTED_SKILL_COUNT, collectDirEntries } from './catalog.js';
export { SkillDocument } from './document.js';
export { SkillSwitches, applySwitches, extractCleanDisabled, extractCleanLanguage, extractCleanSwitches, isConfigCorrupted, readSwitches, } from './switches.js';
// ---------------------------------------------------------------------------
// Config — 默认值写在 schema 里；可选字段用可选属性声明
// ---------------------------------------------------------------------------
export const Config = Schema.object({
    /** 注册到 ctx.skills 的 provider 名称，默认为 superpowers；不可为保留名 runtime */
    providerName: Schema.string().default('superpowers'),
    /** skill 目录绝对路径，默认取包内 skills/；便于本地调试指向其他目录 */
    skillDir: Schema.string(),
    /**
     * 禁言表：键为技能名，值为 true 时该技能对模型与对用户同时关闭。
     * 纯净单一的开关存储结构，彻底清除历史旧版兼容废弃字段。
     *
     * 容灾自愈：Schema 保持 any 声明以确保跨端 JSON-RPC 序列化与客户端 rehydrate 零抛错，
     * 实际读取由 readSwitches/extractCleanDisabled 纯函数在运行时安全提取与归一化。
     */
    disabled: Schema.any().default({}).volatile(),
    /**
     * 技能正文与描述的显示语言偏好（三态）：
     * undefined 跟随宿主界面语言（默认，不是 zh）；'zh' / 'en' 显式锁定。
     * volatile 字段：面板可经 ConfigForm 通道写入，改后随 loader/volatile-update 事件
     * 让 Provider 在下轮 list/get 读到新语言。
     *
     * 容灾自愈：Schema 保持 any 声明以确保跨端 JSON-RPC 序列化与客户端 rehydrate 零抛错，
     * 实际读取由 readSwitches/extractCleanLanguage 纯函数在运行时安全归一化。
     */
    language: Schema.any().default(undefined).volatile(),
})
    // 断言为 Schema<Config>：volatile() 的输出类型来自 schemastery 的传递依赖 cosmokit，
    // 在 pnpm isolated 布局下它只能经 .pnpm 内部路径引用，tsc 的声明发射拒绝写出这种
    // 不可移植路径（TS2742）。Config 接口已用 cordis 重导出的 Volatile 精确描述同一形状，
    // 断言只是让声明发射改写这个 specifier，不改变任何运行时行为。
    .description('Superpowers 技能套件配置');
// ---------------------------------------------------------------------------
// 插件元信息
// ---------------------------------------------------------------------------
export const name = 'superpowers';
export const inject = ['skills'];
// ---------------------------------------------------------------------------
// 常量与校验
// ---------------------------------------------------------------------------
// 同层内 rank 值越小优先级越高（官方注册表升序裁决），10 低于
// filesystem 项目/用户根(100–500) 与官方 bundled(600)；跨层时最近层直接胜出，rank 不参与。
const SUPERPOWERS_RANK = 10;
const RUNTIME_PROVIDER = 'runtime';
function assertNotRuntimeProvider(providerName) {
    if (providerName === RUNTIME_PROVIDER) {
        throw new Error(`[superpowers] providerName "${RUNTIME_PROVIDER}" 为保留名，不可用`);
    }
}
function resolveDefaultSkillDir(configSkillDir) {
    if (configSkillDir)
        return resolve(configSkillDir);
    // 包内 skills/ 目录：相对于本文件 lib/superpowers.js -> ../skills
    // ESM 产物下 import.meta.url 始终可用，不做静默降级；解析失败则让调用方感知
    const here = fileURLToPath(import.meta.url);
    return resolve(dirname(here), '..', 'skills');
}
/**
 * 从宿主 settings 服务读出界面语言偏好，并区分为「暂时不可知」与「可判定的稳定结果」。
 *
 * settings 服务不在本插件 inject 列表：headless/CLI 组合里它永不存在，
 * 若写进 inject 会让插件永远 PENDING、连技能都不再提供。改用 ctx.get()
 * 的可选读取（cordis 的 get 对缺失服务返回 undefined，不抛错）。
 *
 * 服务缺失、describe 非函数或 describe() 抛错属于未解析状态（cacheable=false），
 * 下一次查询必须重试；describe() 成功返回后，无论有效偏好还是明确无偏好都是
 * 可判定的稳定结果（cacheable=true）。
 */
function probeHostLanguage(ctx) {
    const settings = ctx.get?.('settings');
    if (settings === undefined || typeof settings.describe !== 'function') {
        return { value: undefined, cacheable: false };
    }
    // describe() 属服务内部实现，可能抛错；这层 catch 只保护它，不掩盖服务缺失
    let described;
    try {
        described = settings.describe();
    }
    catch {
        return { value: undefined, cacheable: false };
    }
    const forms = (Array.isArray(described)
        ? described
        : described?.namespaces ?? []);
    const entry = forms.find((d) => d !== null && typeof d === 'object' && d.ns === 'locale');
    const preference = entry?.value?.preference;
    if (typeof preference !== 'string')
        return { value: undefined, cacheable: true };
    // 宿主认任意 BCP47 id（dsh-client-locale 的 LOCALE_ID_PATTERN），内置 8 套词典
    // zh/en/ja/de/es/fr/ru/pt，未匹配时宿主自己回退英文。本插件只有 zh/en 两套描述，
    // 故按主语言前缀归一：zh 开头 -> zh，其余已设置的语言一律跟随宿主默认 -> en。
    // 与浏览器侧 readLanguage 的前缀规则同源，同一语义不再有两套判定。
    const primary = preference.trim().toLowerCase().replace(/_/g, '-').split('-')[0];
    return { value: primary === 'zh' ? 'zh' : 'en', cacheable: true };
}
/**
 * 从宿主 settings 服务读出界面语言偏好；行为与原纯函数契约保持不变。
 */
export function hostLanguageFrom(ctx) {
    return probeHostLanguage(ctx).value;
}
class SuperpowersProvider {
    name;
    catalog;
    ctx;
    control;
    /** 注册期寿命信号：disposer 触发时 abort，用于取消在飞扫描与文档读取。 */
    lifetimeSignal;
    currentSwitches;
    hostLanguageCache;
    hostLanguageResolved = false;
    constructor(ctx, control, config) {
        assertNotRuntimeProvider(config.providerName);
        this.ctx = ctx;
        this.control = control;
        this.lifetimeSignal = control.signal;
        this.name = config.providerName;
        const skillDir = resolveDefaultSkillDir(config.skillDir);
        this.catalog = new SkillCatalog(skillDir);
        // 每次调用重新解包 volatile 引用，保证开关在运行中被改后立即可见
        this.currentSwitches = () => readSwitches(config);
    }
    /**
     * 合并查询信号与注册期寿命信号：任一 abort 都应立即终止本轮等待。
     * 没有查询信号时直接用寿命信号，避免无意义的组合对象。
     */
    #lookupSignal(signal) {
        return signal === undefined ? this.lifetimeSignal : AbortSignal.any([this.lifetimeSignal, signal]);
    }
    /**
     * 宿主界面语言：读 dsh-settings 的 locale 条目 preference（volatile）。
     * settings 服务缺失或 describe() 抛错等未解析结果不缓存，下一次 list/get 自然重查；
     * describe() 成功且明确无偏好时缓存稳定 undefined，避免默认用户每轮重扫 describe()。
     * 正常偏好变化经 loader/volatile-update 与 app-boot/config-reload 调用 invalidate() 清空。
     */
    hostLanguage() {
        if (this.hostLanguageResolved)
            return this.hostLanguageCache;
        const probe = probeHostLanguage(this.ctx);
        if (!probe.cacheable)
            return probe.value;
        this.hostLanguageCache = probe.value;
        this.hostLanguageResolved = true;
        return probe.value;
    }
    /**
     * 让宿主注册表丢弃本 provider 的编目缓存并广播 skills/change，
     * 同时让本包自己的候选快照重算。缺任一方都会导致开关显示已更新而模型侧目录不变。
     */
    invalidate() {
        this.control.invalidate();
        this.catalog.invalidate();
        this.hostLanguageCache = undefined;
        this.hostLanguageResolved = false;
    }
    async list(options) {
        const switches = this.currentSwitches();
        const candidates = await this.catalog.listCandidates(this.name, SUPERPOWERS_RANK, {
            signal: this.#lookupSignal(options.signal),
            // 共享扫描可能被多个调用者共用：寿命信号单独下传，卸载时整轮取消
            lifetimeSignal: this.lifetimeSignal,
            logger: this.ctx.logger,
            language: switches.language ?? this.hostLanguage(),
            switches,
        });
        // 读盘故障或有界重扫后仍无快照时，目录是残缺的：裸数组会被宿主当作
        // 「发现已完成」并把残缺结果缓存成权威目录。显式 complete:false 让它不缓存、
        // 下一轮重新发现。完整时保持裸数组（数组即 complete 简写）。
        return this.catalog.isLastScanComplete() ? candidates : { candidates, complete: false };
    }
    async get(candidate, options) {
        const switches = this.currentSwitches();
        return this.catalog.getDefinition(candidate, this.name, {
            signal: this.#lookupSignal(options.signal),
            lifetimeSignal: this.lifetimeSignal,
            logger: this.ctx.logger,
            language: switches.language ?? this.hostLanguage(),
            switches,
        });
    }
}
// ---------------------------------------------------------------------------
// 插件入口 — 所有副作用走 ctx 注册，随 fiber 卸载自动清理
// ---------------------------------------------------------------------------
export function apply(ctx, config) {
    assertNotRuntimeProvider(config.providerName);
    ctx.logger.info(`[superpowers] registering provider "${config.providerName}"`);
    // 本插件在 plugins.bundle.config 自带配置面板，关闭宿主 Settings 的自动生成页，
    // 避免客户端开始消费自动页时出现第二份入口。settings 是可选能力，放进 inject
    // 子级而不是静态 inject：headless 组合里没有它时插件照常提供技能。
    ctx.inject(['settings'], (sctx) => {
        const settings = sctx.get('settings');
        if (settings === undefined || typeof settings.configure !== 'function')
            return;
        sctx.effect(() => settings.configure({ auto: false }, ctx.fiber));
    });
    // 将 provider 注册与事件监听放入同一个 effect，保证卸载时的清理顺序可控
    ctx.effect(() => {
        let activeProvider;
        const disposeProvider = ctx.skills.registerProvider((control) => {
            activeProvider = new SuperpowersProvider(ctx, control, config);
            return activeProvider;
        });
        // 技能开关是 volatile 配置字段，改动不重挂载插件但会派发此事件。
        // 借它让宿主注册表丢弃编目缓存并广播 skills/change，模型侧下一轮即可拿到新目录。
        const disposeVolatile = ctx.on('loader/volatile-update', () => {
            ctx.logger.debug('[superpowers] skill switches updated, invalidating catalog');
            activeProvider?.invalidate();
        });
        // 宿主语言变更的收敛点：locale.preference 属另一个 profile 条目，它的 loader/volatile-update
        // 只在那条插件自己的 fiber 上广播，本插件收不到。宿主每次应用补丁后广播
        // app-boot/config-reload，在此让技能目录失效并清空 hostLanguageCache：
        // 未配置语言的用户切换宿主语言后，模型侧目录与斜杠菜单才跟着换语言。
        const disposeReload = ctx.on('app-boot/config-reload', () => {
            ctx.logger.debug('[superpowers] host config reloaded, invalidating catalog (host language may have changed)');
            activeProvider?.invalidate();
        });
        return () => {
            // 逆序释放：先摘监听，再注销 provider，最后清理自身快照
            disposeReload();
            disposeVolatile();
            disposeProvider();
            activeProvider?.catalog.invalidate();
        };
    });
}
export default { name, inject, Config, apply, SkillDocument, SkillCatalog };
//# sourceMappingURL=superpowers.js.map