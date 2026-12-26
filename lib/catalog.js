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
import { mkdtemp, mkdir, opendir, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { SkillDocument } from './document.js';
import { applySwitches, SkillSwitches } from './switches.js';
/**
 * 把共享工作的结果包装成「只受本调用者信号影响」的视图。
 *
 * 共享扫描不再听命于任何一个调用者：某个调用者 abort 只让它的等待立即以
 * 同一原因 reject，其它调用者继续等待同一份结果。共享 Promise 的拒绝始终
 * 被这里附着的处理器观察，因此即使先因自身信号 reject 也不会产生
 * unhandled rejection。
 */
function waitWithAbort(shared, signal) {
    if (signal === undefined)
        return shared;
    if (signal.aborted)
        return Promise.reject(signal.reason);
    return new Promise((resolve, reject) => {
        const onAbort = () => reject(signal.reason);
        signal.addEventListener('abort', onAbort, { once: true });
        shared.then((value) => {
            signal.removeEventListener('abort', onAbort);
            resolve(value);
        }, (err) => {
            signal.removeEventListener('abort', onAbort);
            reject(err);
        });
    });
}
/**
 * 判定错误是否来自文件系统 I/O（带 fs errno）而不是文档内容本身。
 *
 * Node 的 fs 错误由系统调用产生，带 syscall/code/errno；YAML 与结构校验错误
 * 只有 message（yaml 的错误虽有 code，但没有 syscall）。以 syscall 为判据
 * 可以准确区分「读盘失败」与「内容解析失败」。
 */
function isFileSystemError(err) {
    return typeof err?.syscall === 'string';
}
/**
 * 增量枚举目录条目并逐条响应取消。
 *
 * fs.readdir 不接受 signal（@types/node 也没有该选项）：把 signal 塞进选项只是
 * 类型强转出来的假穿透，目录一开始枚举就无法中止。opendir 的异步迭代器逐批读取，
 * 因此在条目之间检查取消是真实有效的；目录句柄由调用方在 finally 里关闭。
 */
export async function collectDirEntries(dir, signal) {
    const entries = [];
    for await (const entry of dir) {
        signal?.throwIfAborted();
        entries.push(entry);
    }
    // 迭代结束与 abort 同时发生时，最后一个 await 仍可能正常兑现。
    signal?.throwIfAborted();
    return entries;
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
export const EXPECTED_SKILL_COUNT = 15;
export class SkillCatalog {
    skillDir;
    entriesByName = new Map();
    duplicates = [];
    missingSkillMd = [];
    loadErrors = [];
    // 快照缓存与版本探测状态
    cachedCandidates = null;
    fingerprint = null;
    /**
     * 本轮扫描是否因文件系统故障而残缺。
     *
     * 只在读盘故障（EACCES/EIO/EMFILE/ELOOP…）与有界重扫后仍无指纹时置位；
     * YAML/结构错误不置位：文件内容不变时重试无意义，目录本身仍完整。
     */
    incomplete = false;
    lastScanProviderName;
    lastScanRank;
    lastScanLanguage;
    scanPromise = null;
    invalidateAfterScan = false;
    constructor(skillDir) {
        this.skillDir = skillDir;
    }
    /**
     * 从指定目录异步扫描并构建已预热的 SkillCatalog 深度实例。
     */
    static async fromDirectory(skillDir, options) {
        options?.signal?.throwIfAborted();
        const catalog = new SkillCatalog(skillDir);
        await catalog.scan(options);
        return catalog;
    }
    /**
     * 清空快照与索引，强制下一轮查询重新从磁盘装载。
     *
     * 扫描进行中时绝不能立刻清空：在飞扫描已经写入的条目会被抹掉，而它随后只补回
     * 剩余条目并写入「与磁盘一致」的指纹，靠前的技能就永久消失了。此时只登记
     * 「扫描结束后再失效」，由 scan() 的 finally 在屏障拆除后执行一次真正的清空。
     */
    invalidate() {
        if (this.scanPromise !== null) {
            this.invalidateAfterScan = true;
            return;
        }
        this.#resetState();
    }
    /** invalidate() 的实际清空逻辑；只在没有在飞扫描时执行。 */
    #resetState() {
        this.cachedCandidates = null;
        this.fingerprint = null;
        this.incomplete = false;
        this.lastScanProviderName = undefined;
        this.lastScanRank = undefined;
        this.lastScanLanguage = undefined;
        this.entriesByName.clear();
        this.duplicates.length = 0;
        this.missingSkillMd.length = 0;
        this.loadErrors.length = 0;
    }
    /**
     * 把「技能根目录不存在」记成一份完整的空指纹。
     *
     * 缺失根不是读盘故障：官方 dsh-skill-filesystem 的 discover 同样把缺失根当完整
     * 空根，插件规范也要求缺失目录不用 complete:false 上报。清空旧状态后写入
     * rootMissing 指纹，isLastScanComplete() 仍为 true，宿主因此可以缓存空目录；
     * 下一轮 isDirModified 凭 rootMissing 判「未变」而不重扫。若上报 complete:false，
     * dsh-skill 会置 cacheable=false，每次读技能都重扫并重复告警。
     *
     * 先经 #resetState 清空旧条目而不是走 invalidate()：在飞扫描中 invalidate 只会
     * 登记「扫描后再失效」，finally 会把这里刚写好的指纹再清掉；本分支随即返回，
     * 不会继续写入条目，直接清空是安全的。
     */
    #markRootMissing() {
        this.#resetState();
        this.fingerprint = { rootMissing: true, dirMtimeMs: 0, skillDirs: [], skillMdStats: [] };
    }
    /**
     * 最近一次扫描是否完整可信：指纹已落盘，且没有把文件系统故障记入 loadErrors。
     *
     * 目录内容解析失败（YAML/结构错误）不算不完整：文件不变时重试无意义。
     * 只有读盘故障与有界重扫后仍无快照才意味着结果残缺，此时调用方
     * （SkillProvider.list）应返回 { complete: false }，避免宿主把残缺目录缓存成权威结果。
     */
    isLastScanComplete() {
        return this.fingerprint !== null && !this.incomplete;
    }
    /**
     * 用 opendir 增量枚举技能根目录。
     *
     * 取消在条目之间穿透（readdir 不支持 signal，见 collectDirEntries），
     * 无论正常结束还是抛错，目录句柄都在 finally 里关闭。
     */
    async #readRootEntries(signal) {
        const dir = await opendir(this.skillDir);
        try {
            return await collectDirEntries(dir, signal);
        }
        finally {
            await dir.close().catch(() => { });
        }
    }
    /**
     * 探测目录是否发生变动：与 scan 记录的指纹逐键比对。
     *
     * 稳定场景只做 1 次根 stat + 1 次 readdir；仅当前两键都相同时才逐目录 stat SKILL.md。
     * 不读任何文件内容，保留「未变动时零重复读盘」的初衷。
     */
    async isDirModified(signal) {
        const previous = this.fingerprint;
        if (previous === null)
            return true;
        // 上一轮残缺（读盘故障或有界重扫后仍无快照）：残缺快照不能当权威结果复用。
        if (this.incomplete)
            return true;
        try {
            signal?.throwIfAborted();
            let dirStat;
            try {
                dirStat = await stat(this.skillDir, { signal });
            }
            catch (err) {
                if (signal?.aborted || err?.name === 'AbortError')
                    throw err;
                const code = err?.code;
                // 根目录仍然缺失：缺失根本身就是上一轮记录的完整状态，不算变化，
                // 否则每次查询都会重扫并重复告警。目录重新出现时 stat 成功，走下面的分支。
                if ((code === 'ENOENT' || code === 'ENOTDIR') && previous.rootMissing === true)
                    return false;
                // 其它读盘故障（EACCES/EIO…）判「已变化」，交给扫描重试并记录。
                return true;
            }
            // stat 可能已完成而 abort 同时发生：继续使用结果前必须复核取消。
            signal?.throwIfAborted();
            // 上一轮缺失、这一轮 stat 成功：目录重新出现，必须重扫。
            if (previous.rootMissing)
                return true;
            if (dirStat.mtimeMs !== previous.dirMtimeMs)
                return true;
            const dirents = await this.#readRootEntries(signal);
            signal?.throwIfAborted();
            const dirs = [];
            for (const entry of dirents) {
                signal?.throwIfAborted();
                if (entry.name.startsWith('.'))
                    continue;
                const kind = await this.#classifyRootEntry(entry, signal);
                signal?.throwIfAborted();
                // 目标暂时读不到时判「已变化」：交给扫描记录 loadErrors 并重试，
                // 不能按「不存在」静默跳过，否则技能会无声消失。
                if (kind.kind === 'error')
                    return true;
                if (kind.kind === 'include')
                    dirs.push(entry.name);
            }
            dirs.sort((a, b) => a.localeCompare(b));
            if (dirs.length !== previous.skillDirs.length || dirs.some((name, i) => name !== previous.skillDirs[i]))
                return true;
            for (const [name, mtimeMs, size] of previous.skillMdStats) {
                signal?.throwIfAborted();
                const current = await this.#statOrNull(join(this.skillDir, name, 'SKILL.md'), signal);
                signal?.throwIfAborted();
                // mtime 与 size 都要比：只看时间会漏掉「时间戳被保留或粒度粗」的真实变更
                if ((current?.mtimeMs ?? null) !== mtimeMs || (current?.size ?? null) !== size)
                    return true;
            }
            return false;
        }
        catch (err) {
            if (signal?.aborted || err?.name === 'AbortError')
                throw err;
            return true;
        }
    }
    /** stat 一次文件的 mtime 与 size；仅文件缺失返回 null，其它错误必须抛出（缺失本身也是状态的一部分）。 */
    async #statOrNull(path, signal) {
        try {
            // signal 必须交给 stat：取消只在两次 await 之间被检查，stat 卡在慢速或网络
            // 文件系统时无法及时穿透。@types/node 的 StatOptions 尚未声明 signal
            // （运行时已支持，中止会立即 reject），故用显式扩展类型。
            const st = await stat(path, { signal });
            return { mtimeMs: st.mtimeMs, size: st.size };
        }
        catch (err) {
            const code = err?.code;
            if (code === 'ENOENT' || code === 'ENOTDIR')
                return null;
            // 吞掉 EACCES/EIO 等故障会让指纹比对误判「未变化」、错误被永久缓存。
            // 抛出后由 isDirModified 的 catch 判为「已变化」，下一轮重试。
            throw err;
        }
    }
    /**
     * 分类技能根目录下的一个 dirent。
     *
     * - 普通目录：直接纳入；
     * - 符号链接 / junction：stat 目标，指向目录才纳入（把技能目录链接进来是常见组织方式）；
     * - 悬空链接（ENOENT/ENOTDIR）：静默跳过，链接失效本身不算错误；
     * - 其它 stat 故障（EACCES/EIO/ELOOP…）：带回给调用方记录，不能静默吞掉，
     *   否则用户只会看到技能数量莫名变少而没有任何线索。
     */
    async #classifyRootEntry(entry, signal) {
        if (entry.isDirectory())
            return { kind: 'include' };
        if (!entry.isSymbolicLink())
            return { kind: 'skip' };
        const target = join(this.skillDir, entry.name);
        try {
            const st = await stat(target, { signal });
            signal?.throwIfAborted();
            return st.isDirectory() ? { kind: 'include' } : { kind: 'skip' };
        }
        catch (err) {
            if (signal?.aborted || err?.name === 'AbortError')
                throw err;
            const code = err?.code;
            if (code === 'ENOENT' || code === 'ENOTDIR')
                return { kind: 'skip' };
            return { kind: 'error', path: target, error: String(err?.message ?? err) };
        }
    }
    /**
     * 执行全量目录遍历与技能索引构建（含并发重入合并屏障）。
     *
     * 并发语义：同一时刻只有一轮磁盘扫描，但它属于「所有等待者」而不是第一个
     * 调用者。内部 AbortController 只跟随 lifetimeSignal（插件寿命）；每个调用者
     * 拿到的是 waitWithAbort 包装后的视图，自己的 signal abort 只结束自己的等待，
     * 既不连坐其它等待者，也不让共享工作白跑。
     */
    async scan(options) {
        options?.signal?.throwIfAborted();
        if (this.scanPromise !== null)
            return waitWithAbort(this.scanPromise, options?.signal);
        const controller = new AbortController();
        const lifetime = options?.lifetimeSignal;
        const onLifetimeAbort = () => controller.abort(lifetime?.reason);
        if (lifetime !== undefined) {
            if (lifetime.aborted)
                controller.abort(lifetime.reason);
            else
                lifetime.addEventListener('abort', onLifetimeAbort, { once: true });
        }
        this.scanPromise = this.#scanInternal({ ...options, signal: controller.signal }).finally(() => {
            this.scanPromise = null;
            lifetime?.removeEventListener('abort', onLifetimeAbort);
            // 屏障拆除后再执行扫描期间登记过的失效，保证在飞扫描的条目先完整落地
            if (this.invalidateAfterScan) {
                this.invalidateAfterScan = false;
                this.invalidate();
            }
        });
        return waitWithAbort(this.scanPromise, options?.signal);
    }
    async #scanInternal(options) {
        const signal = options?.signal;
        const logger = options?.logger;
        // 每轮扫描重新判定完整性；故障分支在下方逐处置位。
        this.incomplete = false;
        let dirStat;
        try {
            dirStat = await stat(this.skillDir, { signal });
        }
        catch (err) {
            const code = err?.code;
            if (code === 'ENOENT' || code === 'ENOTDIR') {
                logger?.warn(`[SkillCatalog] skillDir not found: ${this.skillDir}`);
                this.#markRootMissing();
                return;
            }
            throw err;
        }
        signal?.throwIfAborted();
        let dirents;
        try {
            dirents = await this.#readRootEntries(signal);
        }
        catch (err) {
            const code = err?.code;
            if (code === 'ENOENT' || code === 'ENOTDIR') {
                logger?.warn(`[SkillCatalog] skillDir not found: ${this.skillDir}`);
                this.#markRootMissing();
                return;
            }
            throw err;
        }
        signal?.throwIfAborted();
        // 重置内存临时状态
        this.entriesByName.clear();
        this.duplicates.length = 0;
        this.missingSkillMd.length = 0;
        this.loadErrors.length = 0;
        this.cachedCandidates = null;
        const sorted = [];
        for (const entry of dirents) {
            signal?.throwIfAborted();
            if (entry.name.startsWith('.'))
                continue;
            const kind = await this.#classifyRootEntry(entry, signal);
            signal?.throwIfAborted();
            if (kind.kind === 'include')
                sorted.push(entry);
            else if (kind.kind === 'error') {
                logger?.warn(`[SkillCatalog] stat failed for ${kind.path}: ${kind.error}`);
                this.loadErrors.push({ path: kind.path, error: kind.error });
                this.incomplete = true;
            }
        }
        sorted.sort((a, b) => a.name.localeCompare(b.name));
        // SKILL.md 的 stat 在下面的循环中本就要做，顺手留下 mtime 与 size 作指纹，不增加任何 I/O
        const skillMdStats = new Map();
        for (const entry of sorted) {
            signal?.throwIfAborted();
            const skillPath = join(this.skillDir, entry.name, 'SKILL.md');
            try {
                const skillStat = await stat(skillPath, { signal });
                skillMdStats.set(entry.name, { mtimeMs: skillStat.mtimeMs, size: skillStat.size });
            }
            catch (err) {
                // 取消必须穿透：不能把 AbortError 当成读盘故障记进 loadErrors（仓库 CLAUDE.md 第 5 节）。
                if (signal?.aborted || err?.name === 'AbortError')
                    throw err;
                const code = err?.code;
                if (code === 'ENOENT' || code === 'ENOTDIR') {
                    skillMdStats.set(entry.name, null);
                    logger?.debug?.(`[SkillCatalog] skip ${entry.name}: no SKILL.md (${code})`);
                    this.missingSkillMd.push(entry.name);
                    continue;
                }
                // 非「缺失」类错误（EACCES/EIO/EMFILE/ELOOP…）不能记成 missing：那会把一次
                // 故障永久缓存在指纹里（下一轮 null === null 判「未变」），技能从此静默消失。
                // 记入 loadErrors 供 verifyIntegrity 暴露；指纹写永不等于真实 stat 的哨兵，
                // 迫使下一轮 isDirModified 判「已变化」而重试，错误因此可自愈。
                const msg = String(err?.message ?? err);
                logger?.warn(`[SkillCatalog] stat failed for ${skillPath} (${code ?? String(err)}): ${msg}`);
                this.loadErrors.push({ path: skillPath, error: msg });
                this.incomplete = true;
                skillMdStats.set(entry.name, { mtimeMs: -1, size: -1 });
                continue;
            }
            // 关键窗口：stat 已成功返回而 abort 同时发生。await 后不复核取消就会
            // 在已取消的扫描里再调一次 SkillDocument.fromFile（虽然真实实现会因其
            // 内部 throwIfAborted 立即拒绝，但「取消后不再开始新读取」的契约已破）。
            signal?.throwIfAborted();
            let doc;
            try {
                doc = await SkillDocument.fromFile(skillPath, signal);
            }
            catch (err) {
                if (signal?.aborted || err?.name === 'AbortError')
                    throw err;
                const msg = String(err?.message ?? err);
                logger?.warn(`[SkillCatalog] skip ${skillPath}: load failed — ${msg}`);
                this.loadErrors.push({ path: skillPath, error: msg });
                /* I/O 故障（EACCES/EIO/EMFILE/ELOOP…）是瞬时的：真实 stat 指纹若留在缓存里，
                   下一轮 isDirModified 会因 stat 未变而判「未变」，技能从此永久消失。
                   覆盖成哨兵迫使重扫，与上面 stat 失败分支同一自愈语义。YAML/结构错误
                   不同：文件内容不变时重试无意义，保留真实指纹避免每轮空转。 */
                if (isFileSystemError(err)) {
                    skillMdStats.set(entry.name, { mtimeMs: -1, size: -1 });
                    this.incomplete = true;
                }
                continue;
            }
            // 只把「同名但来自另一个目录」判为重名。扫描在飞时 getDefinition 可能已把
            // 本目录的条目回写进索引；若只按 has(name) 判重，扫描会把自己的条目当成
            // 重名跳过，留下「新指纹 + 旧正文」，下一轮 isDirModified 判「未变」后
            // 模型永远拿不到新正文。同一目录视为自身，用本轮解析结果覆盖。
            const existing = this.entriesByName.get(doc.name);
            if (existing !== undefined && existing.directoryName !== entry.name) {
                logger?.warn(`[SkillCatalog] skip ${skillPath}: duplicate skill name "${doc.name}"`);
                this.duplicates.push(doc.name);
                continue;
            }
            const nameDrift = doc.name !== entry.name;
            if (nameDrift) {
                logger?.warn(`[SkillCatalog] skill name "${doc.name}" != directory "${entry.name}" (using frontmatter)`);
            }
            const catalogEntry = {
                directoryName: entry.name,
                skillPath,
                document: doc,
                nameDrift,
            };
            this.entriesByName.set(doc.name, catalogEntry);
        }
        signal?.throwIfAborted();
        // 指纹在 scan 末尾一次性写入：中途 abort 抛出即不写，状态仍为上一轮的完整指纹，
        // 下一轮 listCandidates 因 cachedCandidates === null 短路全量重扫自愈。
        this.fingerprint = {
            dirMtimeMs: dirStat.mtimeMs,
            skillDirs: sorted.map((e) => e.name),
            skillMdStats: sorted.map((e) => {
                const st = skillMdStats.get(e.name);
                return [e.name, st?.mtimeMs ?? null, st?.size ?? null];
            }),
        };
    }
    /**
     * 映射当前有效技能为 DSH SkillCandidate 快照。
     * 自动按 mtime 评估有效性，未变动时直接复用不可变快照，零重复读盘。
     */
    async listCandidates(providerName, rank, options) {
        options?.signal?.throwIfAborted();
        // 未指定语言时对齐宿主 FALLBACK_LOCALE(en)：只有显式 zh 才取中文描述。
        // 宿主 preference 未设置时活动语言由浏览器/系统决定，最终兜底英文，
        // 因此这里不能把 undefined 折叠成 zh（会在英/日/德界面上显示中文）。
        const language = options?.language === 'zh' ? 'zh' : 'en';
        // isDirModified 内部有多处 await：等待期间 invalidate() 可能同步清空全部状态
        // （cachedCandidates 与 lastScan* 都被 #resetState 置空）。所有决策输入必须在
        // await 之后重新读取，不能把 await 之前算出的布尔值当真。
        const diskModified = await this.isDirModified(options?.signal);
        const needsRebuild = this.lastScanLanguage !== language;
        const needsDiskScan = options?.forceScan ||
            this.cachedCandidates === null ||
            this.lastScanProviderName !== providerName ||
            this.lastScanRank !== rank ||
            diskModified;
        if (needsDiskScan) {
            await this.scan(options);
            // 扫描期间登记过失效时，finally 已把状态真正清空：此刻直接建快照会把空目录
            // 发布成 cachedCandidates 并永久缓存。有界重扫最多 2 次，避免持续失效时死循环。
            let retries = 0;
            while (this.fingerprint === null && retries < 2) {
                retries += 1;
                await this.scan(options);
            }
            // 有界重扫仍拿不到指纹：目录确实残缺，标记不完整供 Provider 返回 complete:false。
            if (this.fingerprint === null)
                this.incomplete = true;
        }
        if (needsDiskScan || needsRebuild) {
            const list = [];
            for (const entry of this.entriesByName.values()) {
                list.push(entry.document.toCandidate(providerName, rank, language));
            }
            this.cachedCandidates = Object.freeze(list);
            this.lastScanProviderName = providerName;
            this.lastScanRank = rank;
            this.lastScanLanguage = language;
        }
        const candidates = this.cachedCandidates;
        if (candidates === null) {
            // 有界重试后仍无快照（扫描被持续打断）：返回空数组并告警，绝不在 null 上 map。
            options?.logger?.warn('[SkillCatalog] listCandidates: catalog unavailable after bounded rescans, returning empty list');
            return [];
        }
        return options?.switches ? candidates.map((candidate) => applySwitches(candidate, options.switches)) : candidates;
    }
    /**
     * 根据候选技能的 locator 与名称解析出完整 SkillDefinition。
     * 优先命中内存缓存；若发生热重读，自动自愈更新回内存映射，消除状态撕裂缝隙。
     */
    async getDefinition(candidate, providerName, options) {
        // 入口一次性合并生命周期信号与查询信号；该单次热重读不维护共享 Promise，无需内部 controller。
        const signal = options?.lifetimeSignal !== undefined && options?.signal !== undefined
            ? AbortSignal.any([options.lifetimeSignal, options.signal])
            : (options?.lifetimeSignal ?? options?.signal);
        signal?.throwIfAborted();
        // 未指定语言时对齐宿主 FALLBACK_LOCALE(en)：只有显式 zh 才取中文描述。
        // 宿主 preference 未设置时活动语言由浏览器/系统决定，最终兜底英文，
        // 因此这里不能把 undefined 折叠成 zh（会在英/日/德界面上显示中文）。
        const language = options?.language === 'zh' ? 'zh' : 'en';
        const locator = candidate.locator;
        if (!locator?.path)
            return undefined;
        const returnDefinition = (def) => {
            if (def === undefined || !options?.switches)
                return def;
            return applySwitches(def, options.switches);
        };
        // 优先命中内存缓存
        const cached = this.entriesByName.get(candidate.name);
        if (cached && cached.skillPath === locator.path) {
            return returnDefinition(cached.document.toDefinition(providerName, language));
        }
        // 若缓存未命中则重新从文件读取
        let doc;
        try {
            doc = await SkillDocument.fromFile(locator.path, signal);
        }
        catch (err) {
            if (signal?.aborted || err?.name === 'AbortError')
                throw err;
            const code = err?.code;
            if (code === 'ENOENT')
                return undefined;
            options?.logger?.warn(`[SkillCatalog] get ${candidate.name}: read failed (${code ?? String(err)})`);
            return undefined;
        }
        signal?.throwIfAborted();
        if (doc.name !== candidate.name) {
            options?.logger?.warn(`[SkillCatalog] get ${candidate.name}: name drift "${doc.name}" != "${candidate.name}"`);
            return undefined;
        }
        // 自愈回写：将重新读取解析出的文档更新进内部索引，保持状态严格一致。
        // 目录名必须从 locator 的真实路径推导：走到这里说明 cached（若有）指向的是
        // 另一个目录（同路径已在上面早退），沿用它的 directoryName 会把旧目录名记到
        // 新 skillPath 上，制造假 nameDrift，下一轮扫描还会把真实目录判成重名。
        const dirName = basename(dirname(locator.path));
        const updatedEntry = {
            directoryName: dirName,
            skillPath: locator.path,
            document: doc,
            nameDrift: doc.name !== dirName,
        };
        this.entriesByName.set(doc.name, updatedEntry);
        this.cachedCandidates = null; // 快照失效，以便下一轮刷新
        return returnDefinition(doc.toDefinition(providerName, language));
    }
    /**
     * 执行 SkillCatalog 自身边界契约自检（排重与漂移探测）。
     */
    static async selfTest() {
        const results = [];
        const runCheck = async (name, fn) => {
            try {
                await fn();
                results.push({ name, ok: true });
            }
            catch (err) {
                results.push({ name, ok: false, error: err?.message ?? String(err) });
            }
        };
        await runCheck('目录排重', async () => {
            const base = await mkdtemp(join(tmpdir(), 'sp-dup-'));
            try {
                const md = '---\nname: same-name\ndescription: d\n---\nbody';
                await mkdir(join(base, 'alpha'));
                await mkdir(join(base, 'bravo'));
                await Promise.all([writeFile(join(base, 'alpha', 'SKILL.md'), md), writeFile(join(base, 'bravo', 'SKILL.md'), md)]);
                const cat = await SkillCatalog.fromDirectory(base);
                if (cat.verifyIntegrity().duplicates.length !== 1)
                    throw new Error('duplicates != 1');
            }
            finally {
                await rm(base, { recursive: true, force: true }).catch(() => { });
            }
        });
        await runCheck('name drift', async () => {
            const base = await mkdtemp(join(tmpdir(), 'sp-drift-'));
            try {
                await mkdir(join(base, 'dir-name'));
                await writeFile(join(base, 'dir-name', 'SKILL.md'), '---\nname: other-name\ndescription: d\n---\nbody');
                const cat = await SkillCatalog.fromDirectory(base);
                if (!cat.verifyIntegrity().entries[0]?.nameDrift)
                    throw new Error('nameDrift 未生效');
            }
            finally {
                await rm(base, { recursive: true, force: true }).catch(() => { });
            }
        });
        await runCheck('正文编辑触发重扫', async () => {
            const base = await mkdtemp(join(tmpdir(), 'sp-mtime-'));
            try {
                await mkdir(join(base, 'demo'));
                const file = join(base, 'demo', 'SKILL.md');
                // 固定时间戳：写入后把 mtime 设成同一个确定值，复现 cp -p / rsync -t 这类
                // 「内容变了但时间戳被保留」的场景。只比 mtime 的实现会误判「未变」。
                const fixed = new Date('2020-01-01T00:00:00Z');
                await writeFile(file, '---\nname: demo\ndescription: v1\n---\nbody');
                await utimes(file, fixed, fixed);
                const cat = await SkillCatalog.fromDirectory(base);
                const first = await cat.listCandidates('probe', 10);
                if (first[0]?.description !== 'v1')
                    throw new Error('初始描述不对: ' + first[0]?.description);
                await writeFile(file, '---\nname: demo\ndescription: v2\n---\nbody-v2-longer');
                await utimes(file, fixed, fixed);
                const second = await cat.listCandidates('probe', 10);
                if (second[0]?.description !== 'v2')
                    throw new Error('编辑正文未触发重扫: 仍为 ' + second[0]?.description);
                // list 与 getDefinition 必须同源：热重读自愈不能替私有指纹兜底
                const def = await cat.getDefinition(second[0], 'probe');
                if (!def || !def.content.includes('body-v2-longer'))
                    throw new Error('getDefinition 与 list 不同源');
            }
            finally {
                await rm(base, { recursive: true, force: true }).catch(() => { });
            }
        });
        await runCheck('扫描中失效不留残缺目录', async () => {
            const base = await mkdtemp(join(tmpdir(), 'sp-inv-'));
            try {
                const names = Array.from({ length: 15 }, (_, i) => 's' + String(i).padStart(2, '0'));
                for (const name of names) {
                    await mkdir(join(base, name));
                    await writeFile(join(base, name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${name}\n---\nbody`);
                }
                const cat = new SkillCatalog(base);
                // 包装文档解析：只统计本目录的读取，第 5 次时模拟外部失效事件
                // （volatile-update、config-reload 与外部显式失效都会在扫描进行中触发 invalidate）。
                const originalFromFile = SkillDocument.fromFile;
                let reads = 0;
                SkillDocument.fromFile = async (filePath, signal) => {
                    if (filePath.startsWith(base)) {
                        reads += 1;
                        if (reads === 5)
                            cat.invalidate();
                    }
                    return originalFromFile(filePath, signal);
                };
                try {
                    const first = await cat.listCandidates('probe', 10);
                    if (first.length !== names.length)
                        throw new Error(`扫描中失效后只剩 ${first.length}/${names.length} 个技能`);
                    const second = await cat.listCandidates('probe', 10);
                    if (second.length !== names.length)
                        throw new Error(`第二次查询仍残缺: ${second.length}/${names.length}`);
                }
                finally {
                    SkillDocument.fromFile = originalFromFile;
                }
            }
            finally {
                await rm(base, { recursive: true, force: true }).catch(() => { });
            }
        });
        await runCheck('增量新建技能可见', async () => {
            const base = await mkdtemp(join(tmpdir(), 'sp-incr-'));
            try {
                await mkdir(join(base, 'alpha'));
                await writeFile(join(base, 'alpha', 'SKILL.md'), '---\nname: alpha\ndescription: a\n---\nbody');
                const cat = await SkillCatalog.fromDirectory(base);
                // 先建目录后写 SKILL.md：纯目录 mtime 判据对此完全不可见（修复前稳定失败）
                await mkdir(join(base, 'inc'));
                const afterMkdir = await cat.listCandidates('probe', 10);
                if (afterMkdir.some((x) => x.name === 'inc'))
                    throw new Error('空目录不应出现在清单');
                await writeFile(join(base, 'inc', 'SKILL.md'), '---\nname: inc\ndescription: i\n---\nbody');
                const afterWrite = await cat.listCandidates('probe', 10);
                if (!afterWrite.some((x) => x.name === 'inc'))
                    throw new Error('增量新建未触发重扫');
            }
            finally {
                await rm(base, { recursive: true, force: true }).catch(() => { });
            }
        });
        await runCheck('删除技能目录后移除', async () => {
            const base = await mkdtemp(join(tmpdir(), 'sp-rm-'));
            try {
                await mkdir(join(base, 'alpha'));
                await writeFile(join(base, 'alpha', 'SKILL.md'), '---\nname: alpha\ndescription: a\n---\nbody');
                const cat = await SkillCatalog.fromDirectory(base);
                await rm(join(base, 'alpha'), { recursive: true, force: true });
                const after = await cat.listCandidates('probe', 10);
                if (after.some((x) => x.name === 'alpha'))
                    throw new Error('删除目录未生效');
            }
            finally {
                await rm(base, { recursive: true, force: true }).catch(() => { });
            }
        });
        await runCheck('双语描述按语言取词且正文恒英文', async () => {
            const base = await mkdtemp(join(tmpdir(), 'sp-bi-'));
            try {
                await mkdir(join(base, 'demo'));
                await writeFile(join(base, 'demo', 'SKILL.md'), '---\nname: demo\ndescription: "Superpower Skill: English description"\ndescription_zh: 中文描述\n---\nEnglish body');
                const catalog = await SkillCatalog.fromDirectory(base);
                const fallback = await catalog.listCandidates('probe', 10);
                if (!fallback[0]?.description.startsWith('Superpower Skill: ')) {
                    throw new Error('未指定语言时应默认英文（宿主 FALLBACK_LOCALE）: ' + fallback[0]?.description);
                }
                const zh = await catalog.listCandidates('probe', 10, { language: 'zh' });
                if (zh[0]?.description !== '中文描述')
                    throw new Error('zh 描述不对: ' + zh[0]?.description);
                const en = await catalog.listCandidates('probe', 10, { language: 'en' });
                if (!en[0]?.description.startsWith('Superpower Skill: '))
                    throw new Error('en 描述未命中: ' + en[0]?.description);
                const def = await catalog.getDefinition(en[0], 'probe', { language: 'en' });
                if (!def?.content.includes('English body'))
                    throw new Error('正文未命中: ' + def?.content);
                if (def?.description !== 'Superpower Skill: English description')
                    throw new Error('getDefinition en 描述不对');
                const back = await catalog.getDefinition(en[0], 'probe', { language: 'zh' });
                if (back?.description !== '中文描述')
                    throw new Error('getDefinition zh 描述不对');
            }
            finally {
                await rm(base, { recursive: true, force: true }).catch(() => { });
            }
        });
        await runCheck('描述变更触发重扫', async () => {
            const base = await mkdtemp(join(tmpdir(), 'sp-bi2-'));
            try {
                await mkdir(join(base, 'demo'));
                await writeFile(join(base, 'demo', 'SKILL.md'), '---\nname: demo\ndescription: en-v1\ndescription_zh: zh-v1\n---\nbody');
                const catalog = await SkillCatalog.fromDirectory(base);
                const first = await catalog.listCandidates('probe', 10, { language: 'zh' });
                if (first[0]?.description !== 'zh-v1')
                    throw new Error('zh 初值不对: ' + first[0]?.description);
                await new Promise((r) => setTimeout(r, 25));
                await writeFile(join(base, 'demo', 'SKILL.md'), '---\nname: demo\ndescription: en-v2\ndescription_zh: zh-v2\n---\nbody');
                const second = await catalog.listCandidates('probe', 10, { language: 'zh' });
                if (second[0]?.description !== 'zh-v2')
                    throw new Error('描述编辑未触发重扫: ' + second[0]?.description);
            }
            finally {
                await rm(base, { recursive: true, force: true }).catch(() => { });
            }
        });
        await runCheck('verifyIntegrity.ok 计入缺失 SKILL.md', async () => {
            const base = await mkdtemp(join(tmpdir(), 'sp-ok-'));
            try {
                await mkdir(join(base, 'empty-dir'));
                const cat = await SkillCatalog.fromDirectory(base);
                if (cat.verifyIntegrity().ok !== false)
                    throw new Error('ok 未计入 missingSkillMd');
                if (cat.verifyIntegrity().missingSkillMd.length !== 1)
                    throw new Error('missingSkillMd 收集数量不对');
            }
            finally {
                await rm(base, { recursive: true, force: true }).catch(() => { });
            }
        });
        await runCheck('scan 取消穿透且不留脏错误', async () => {
            const base = await mkdtemp(join(tmpdir(), 'sp-abort-'));
            try {
                await mkdir(join(base, 'demo'));
                await writeFile(join(base, 'demo', 'SKILL.md'), '---\nname: demo\ndescription: d\n---\nbody');
                const cat = new SkillCatalog(base);
                const ctrl = new AbortController();
                ctrl.abort();
                let threw = null;
                try {
                    await cat.scan({ signal: ctrl.signal });
                }
                catch (err) {
                    threw = err;
                }
                if (!threw || threw?.name !== 'AbortError') {
                    throw new Error('scan 未能重抛 AbortError: ' + String(threw));
                }
                if (cat.verifyIntegrity().errors.length !== 0) {
                    throw new Error('取消异常被意外计入 loadErrors 脏状态');
                }
            }
            finally {
                await rm(base, { recursive: true, force: true }).catch(() => { });
            }
        });
        await runCheck('getDefinition 自定义原因中止穿透', async () => {
            const base = await mkdtemp(join(tmpdir(), 'sp-getabort-'));
            try {
                await mkdir(join(base, 'demo'));
                await writeFile(join(base, 'demo', 'SKILL.md'), '---\nname: demo\ndescription: d\n---\nbody');
                const cat = await SkillCatalog.fromDirectory(base);
                const candidate = (await cat.listCandidates('probe', 10))[0];
                const ctrl = new AbortController();
                ctrl.abort(new Error('custom-timeout-reason'));
                let threw = null;
                try {
                    await cat.getDefinition(candidate, 'probe', { signal: ctrl.signal });
                }
                catch (err) {
                    threw = err;
                }
                if (!threw || threw?.message !== 'custom-timeout-reason') {
                    throw new Error('未能正确重抛自定义中止原因: ' + String(threw));
                }
            }
            finally {
                await rm(base, { recursive: true, force: true }).catch(() => { });
            }
        });
        return results;
    }
    /**
     * 执行完整的核心规范测试套件，返回聚合体检报告（测试表面即接口）。
     */
    static async verifySpecification() {
        const [docResults, catResults, switchResults] = await Promise.all([
            SkillDocument.selfTest(),
            SkillCatalog.selfTest(),
            SkillSwitches.selfTest(),
        ]);
        const results = [...docResults, ...catResults, ...switchResults];
        const passed = results.filter((r) => r.ok).length;
        const failed = results.length - passed;
        return {
            total: results.length,
            passed,
            failed,
            results,
            ok: failed === 0,
        };
    }
    /**
     * 生成目录健康度与一致性完整体检报告（供 verify 脚本与 CI 质量门禁复用）。
     */
    verifyIntegrity() {
        const entries = Array.from(this.entriesByName.values());
        // 失败源（重复/缺失 SKILL.md/读盘错误/名称漂移）与「最近一次扫描完整可信」
        // 共同决定 ok：持续失效耗尽后 entries/loadErrors 已被清空，必须靠完整性拦住假绿。
        // 不把打包技能总数写进通用 ok：自定义 skillDir 的合法目录不一定有 15 个技能。
        const ok = this.isLastScanComplete() &&
            this.duplicates.length === 0 &&
            this.missingSkillMd.length === 0 &&
            this.loadErrors.length === 0 &&
            entries.every((e) => !e.nameDrift);
        return {
            total: entries.length,
            entries,
            duplicates: [...this.duplicates],
            missingSkillMd: [...this.missingSkillMd],
            errors: [...this.loadErrors],
            ok,
        };
    }
}
//# sourceMappingURL=catalog.js.map