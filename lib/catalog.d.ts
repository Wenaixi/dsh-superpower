/**
 * @wenaixi/dsh-superpower — SkillCatalog 深度模块
 *
 * 封装技能目录的发现、遍历、健康探测、排重、名称漂移校验与版本化快照索引。
 *
 * 核心设计：
 * - Depth: 将文件系统遍历、mtime 存活检测、去重、状态回写与快照复用隐藏在极简接口之后；
 * - Locality: 集中管理技能目录发现逻辑、缓存一致性与规范合规规则；
 * - Leverage: 同时支撑 SuperpowersProvider 高性能运行时与 verify.mjs 质检治理。
 */
import type { SkillCandidate, SkillDefinition } from '@deepseek-ai/dsh-skill';
import { SkillDocument, type SpecificationTestResult } from './document.js';
import { SkillSwitches } from './switches.js';
export interface CatalogLogger {
    warn(msg: string): void;
    debug?(msg: string): void;
    info?(msg: string): void;
}
export interface CatalogLookupOptions {
    signal?: AbortSignal;
    /**
     * 与单次查询解耦的生命周期信号（插件卸载时由宿主 disposer 触发）。
     * 共享扫描由内部 AbortController 驱动，此信号 abort 时连带取消它，
     * 避免「调用者都还在等、插件的寿命却已结束」的悬挂扫描；
     * getDefinition 的单次热重读同样合并此信号与 options.signal。
     */
    lifetimeSignal?: AbortSignal;
    logger?: CatalogLogger;
    forceScan?: boolean;
    language?: 'zh' | 'en';
    switches?: SkillSwitches;
}
/**
 * 增量枚举目录条目并逐条响应取消。
 *
 * fs.readdir 不接受 signal（@types/node 也没有该选项）：把 signal 塞进选项只是
 * 类型强转出来的假穿透，目录一开始枚举就无法中止。opendir 的异步迭代器逐批读取，
 * 因此在条目之间检查取消是真实有效的；目录句柄由调用方在 finally 里关闭。
 */
export declare function collectDirEntries(dir: AsyncIterable<import('node:fs').Dirent>, signal?: AbortSignal): Promise<import('node:fs').Dirent[]>;
export interface CatalogEntry {
    directoryName: string;
    skillPath: string;
    document: SkillDocument;
    nameDrift: boolean;
}
export interface SpecificationReport {
    total: number;
    passed: number;
    failed: number;
    results: SpecificationTestResult[];
    ok: boolean;
}
/**
 * 目录变更指纹：scan 结束时一次性原子写入的三键聚合。
 *
 * 三键各自覆盖一类变更，缺一即产生「静默返回过期目录」的窗口：
 * - dirMtimeMs：技能根目录自身的 mtime，覆盖根级条目的增删与直接子文件改写；
 * - skillDirs：根级技能目录名集合，覆盖「先建目录、稍后才写 SKILL.md」的增量场景
 *   （该场景不改根目录 mtime，历史上完全不可见）；
 * - skillMdStats：每个技能目录下 SKILL.md 的 mtime 与 size（缺失记 null），覆盖正文编辑、
 *   SKILL.md 删除与延迟创建——SKILL.md 位于子层，其任何变更对根目录 mtime 不可见。
 *   size 是独立于时间的第二维度：cp -p / rsync -t / 解压归档会保留旧 mtime，
 *   粗粒度文件系统也会把两次写入截断到同一时间戳，只比 mtime 会永久返回旧内容。
 */
/**
 * 本包默认打包的技能数量：verify.mjs 与 check-skill-switches.mjs 的断言唯一事实源。
 * 新增/删除技能时必须同步修改此值，其余消费点一律经引用取用，禁止散落魔法数。
 */
export declare const EXPECTED_SKILL_COUNT = 15;
export interface CatalogFingerprint {
    /**
     * 上一轮扫描时技能根目录不存在（ENOENT/ENOTDIR）。
     *
     * 缺失根是「完整的空目录」而不是故障：官方 dsh-skill-filesystem 的 discover 同样
     * 把缺失根当完整空根处理，插件规范也要求缺失目录不用 complete:false 上报。
     * 该标记让 isDirModified 在目录仍未出现时判「未变化」，避免每次查询都重扫并重复告警。
     */
    rootMissing?: boolean;
    dirMtimeMs: number;
    skillDirs: string[];
    /**
     * [目录名, SKILL.md 的 mtimeMs, SKILL.md 的 size]。
     * SKILL.md 缺失（ENOENT/ENOTDIR）时后两项为 null；其它 stat 故障记为
     * [-1, -1] 哨兵（永不等于真实 stat），迫使下一轮探测判「已变化」并重试。
     */
    skillMdStats: [string, number | null, number | null][];
}
export interface CatalogIntegrityReport {
    total: number;
    entries: CatalogEntry[];
    duplicates: string[];
    missingSkillMd: string[];
    errors: {
        path: string;
        error: string;
    }[];
    ok: boolean;
}
export declare class SkillCatalog {
    #private;
    readonly skillDir: string;
    private readonly entriesByName;
    private readonly duplicates;
    private readonly missingSkillMd;
    private readonly loadErrors;
    private cachedCandidates;
    private fingerprint;
    /**
     * 本轮扫描是否因文件系统故障而残缺。
     *
     * 只在读盘故障（EACCES/EIO/EMFILE/ELOOP…）与有界重扫后仍无指纹时置位；
     * YAML/结构错误不置位：文件内容不变时重试无意义，目录本身仍完整。
     */
    private incomplete;
    private lastScanProviderName?;
    private lastScanRank?;
    private lastScanLanguage?;
    private scanPromise;
    private invalidateAfterScan;
    constructor(skillDir: string);
    /**
     * 从指定目录异步扫描并构建已预热的 SkillCatalog 深度实例。
     */
    static fromDirectory(skillDir: string, options?: CatalogLookupOptions): Promise<SkillCatalog>;
    /**
     * 清空快照与索引，强制下一轮查询重新从磁盘装载。
     *
     * 扫描进行中时绝不能立刻清空：在飞扫描已经写入的条目会被抹掉，而它随后只补回
     * 剩余条目并写入「与磁盘一致」的指纹，靠前的技能就永久消失了。此时只登记
     * 「扫描结束后再失效」，由 scan() 的 finally 在屏障拆除后执行一次真正的清空。
     */
    invalidate(): void;
    /**
     * 最近一次扫描是否完整可信：指纹已落盘，且没有把文件系统故障记入 loadErrors。
     *
     * 目录内容解析失败（YAML/结构错误）不算不完整：文件不变时重试无意义。
     * 只有读盘故障与有界重扫后仍无快照才意味着结果残缺，此时调用方
     * （SkillProvider.list）应返回 { complete: false }，避免宿主把残缺目录缓存成权威结果。
     */
    isLastScanComplete(): boolean;
    /**
     * 探测目录是否发生变动：与 scan 记录的指纹逐键比对。
     *
     * 稳定场景只做 1 次根 stat + 1 次 readdir；仅当前两键都相同时才逐目录 stat SKILL.md。
     * 不读任何文件内容，保留「未变动时零重复读盘」的初衷。
     */
    private isDirModified;
    /**
     * 执行全量目录遍历与技能索引构建（含并发重入合并屏障）。
     *
     * 并发语义：同一时刻只有一轮磁盘扫描，但它属于「所有等待者」而不是第一个
     * 调用者。内部 AbortController 只跟随 lifetimeSignal（插件寿命）；每个调用者
     * 拿到的是 waitWithAbort 包装后的视图，自己的 signal abort 只结束自己的等待，
     * 既不连坐其它等待者，也不让共享工作白跑。
     */
    scan(options?: CatalogLookupOptions): Promise<void>;
    /**
     * 映射当前有效技能为 DSH SkillCandidate 快照。
     * 自动按 mtime 评估有效性，未变动时直接复用不可变快照，零重复读盘。
     */
    listCandidates(providerName: string, rank: number, options?: CatalogLookupOptions & {
        language?: 'zh' | 'en';
    }): Promise<readonly SkillCandidate[]>;
    /**
     * 根据候选技能的 locator 与名称解析出完整 SkillDefinition。
     * 优先命中内存缓存；若发生热重读，自动自愈更新回内存映射，消除状态撕裂缝隙。
     */
    getDefinition(candidate: SkillCandidate, providerName: string, options?: CatalogLookupOptions): Promise<SkillDefinition | undefined>;
    /**
     * 执行 SkillCatalog 自身边界契约自检（排重与漂移探测）。
     */
    static selfTest(): Promise<SpecificationTestResult[]>;
    /**
     * 执行完整的核心规范测试套件，返回聚合体检报告（测试表面即接口）。
     */
    static verifySpecification(): Promise<SpecificationReport>;
    /**
     * 生成目录健康度与一致性完整体检报告（供 verify 脚本与 CI 质量门禁复用）。
     */
    verifyIntegrity(): CatalogIntegrityReport;
}
//# sourceMappingURL=catalog.d.ts.map