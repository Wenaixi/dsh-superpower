# Changelog

本项目所有值得记录的变更都记录在这个文件中。

格式基于 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，本项目遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [Unreleased]

## [8.2.0] - 2026-12-26

### Changed

- **破坏性变更 — DSH 依赖与兼容区间对齐 0.4.0-alpha.1**：`engines.dsh` 由 `>=0.3.0-0 <=0.3.99` 收窄为
  `>=0.4.0-alpha.1 <=0.4.99`，只支持 0.4.0 整条线（含当前 alpha 及其后的预发布与正式版），旧 0.3 线支持已移除；
  peerDependencies 的 `@deepseek-ai/cordis` / `@deepseek-ai/schemastery` 对齐宿主随带的 `^4.2.2-alpha.4` /
  `^3.20.2-alpha.4`，`@deepseek-ai/dsh-skill` 收窄为 `>=0.4.0-alpha.1 <=0.4.99`；React 19 运行时不改写。
  devDependencies 升到 `@deepseek-ai/cordis@4.2.2-alpha.4`、`@deepseek-ai/cordis-plugin-loader@1.2.2-alpha.4`、
  `@deepseek-ai/cosmokit@~1.10.2-alpha.4`、`@deepseek-ai/dsh-skill@0.4.0-alpha.1`、`@deepseek-ai/dsh-tool-skill@0.4.0-alpha.1`、
  `@deepseek-ai/schemastery@3.20.2-alpha.4`；新增 `pnpm-workspace.yaml` 记录依赖安装豁免清单。

- **文档与门禁同步 0.4**：`README.md` / `README.zh.md` / `docs/compatibility.md` 更新到 0.4 区间；
  `skills/using-superpowers/references/dsh-tools.md` 的核对基准更新为 `dsh-v0.4.0-alpha.1`；
  `scripts/docs-sync.test.mjs` 的版本表/宿主判定 verdicts 与 `scripts/update-badges.test.mjs` 的徽章期望迁到 0.4 线。

### Removed

- **旧宿主兼容分支**：移除 `src/client.js` 中针对老形状快照（没有 `user`/`base` 分层字段的旧宿主/旧测试桩）的
  `hasLayers` 回退，覆盖判定与修复操作直接按新版 `ConfigFormSnapshot` 契约读取 `snap.user` / `snap.base`；
  客户端与配置韧性测试桩同步补全层字段。

### Fixed

- **取消后的扫描不再发起额外文档读取尝试**：`SkillCatalog` 在 `stat`、目录枚举、`SkillDocument.fromFile` 等可取消的 `await` 之后统一复核 `AbortSignal`。
  修复文件 `stat` 与插件卸载 `abort` 恰好同时完成时，已取消的 `#scanInternal` 仍调用一次 `SkillDocument.fromFile` 的竞态
  （`scripts/catalog-concurrency.test.mjs` #14 在 CI Linux 负载下暴露）。

## [8.1.10] - 2026-12-22

### Added

- **官方依赖与门禁接线**：`devDependencies` 新增 `@deepseek-ai/cordis-plugin-loader@1.2.1`
  与 `@deepseek-ai/dsh-tool-skill@0.3.0-rc.4`；`pnpm verify` 纳入会话目录更新实证探针
  `scripts/verify-session-catalog-update.mjs`，`check-skill-switches.mjs` 新增真实 Loader
  `create/update/await` 的 volatile 派发场景。缺少这两个已声明依赖时，两个探针均按
  fail-closed 非零退出，不再伪装通过。
- **仓库 issue 模板**：新增 `.github/ISSUE_TEMPLATE/diagnosis_report.md`，字段与
  `skills/diagnosing-superpowers/templates/issue.md` 同源，`github-issues.md` 的 fallback 链接可直接渲染。
- **浏览器手动验收依赖声明**：新增 `scripts/browser/requirements.txt`（`playwright==1.66.0`、
  `PyYAML==6.0.5`），README 双语给出安装命令并保持“可选、手动、非自动门禁”边界。
- **回归护栏**：新增 `scripts/document-policy.test.mjs`（调用策略布尔矩阵、旧键拒绝、
  `description_zh` 回退与契约映射）、`scripts/browser/verify_common.py` 共享隔离/脱敏/等待模块，
  以及客户端真实 Config 契约、FIFO/generation 分层桩、并发/脏语言/中英语言提示测试。

### Changed

- **开发依赖对齐 DSH `0.3.0-rc.4`**：`devDependencies` 的 `@deepseek-ai/dsh-skill` 已由
  `0.3.0-rc.1` 刷到 `0.3.0-rc.4`（提交 `ee8487d`），`@deepseek-ai/cordis` 为 `4.2.1`、
  `@deepseek-ai/schemastery` 为 `3.20.1`、`@deepseek-ai/cosmokit` 为 `~1.10.0`，锁文件同步。
  因此下方 `[8.1.9]` 的 Notes 中关于开发依赖的记录只是发布时的历史，以本节为准。
- **`engines.node` 对齐宿主运行时**：由 `>=20` 改为 `^24.22.3 || >=26.13.1`（DSH 宿主自身
  已不支持 Node 20）。两份 README 的 Node 徽章同步更新，并新增
  `scripts/node-badge.test.mjs` 断言徽章解码后与 `engines.node` 逐字相等，区间再变时徽章不会静默漂移。
- **隔离实例指引改一次性 `DSH_HOME`**：`CONTRIBUTING.md` 删除会替换目标 profile 的
  `--from-default-profile` 危险示例，改为先 `export DSH_HOME=/tmp/dsh-verify-$(date +%s)`，
  再用 `dsh plugin --profile verify add @deepseek-ai/dsh-web-app` 新建独立 profile 并安装本地 tarball；
  `docs-sync.test.mjs` 锁定该安全步骤与 `--from-default-profile` 禁令。
- **会话目录探针 fail-closed**：缺 `@deepseek-ai/dsh-tool-skill`、导入失败或 fiber 未激活
  不再 `exit 0` 跳过，改为明确 FAIL 并以非零退出。
- **浏览器验收工具加固**：两个 Python 脚本新增显式 `DSH_VERIFY_ISOLATED=1` 隔离守卫
  （拒绝 3080、非回环、query token、真实 `~/.dsh` 与主 profile，失败前不导入 playwright/不写探针）、
  仅输出本插件脱敏摘要、子 Node 探针去除 `DSH_WEB_TOKEN`/令牌环境变量；UI 脚本等待超时或目标禁用
  即失败，YAML 断言改用 `yaml.safe_load` 结构判定，定位限定工具条/语言栏/搜索框并按中英宿主选文案；
  模型探针补 `language` 传递与包名/版本/真实路径输出，支持 `VERIFY_EXPECTED_PLUGIN_ROOT` 拒绝旧包，
  docstring/README 明确其仅为无继承层 `disabled` YAML 重放辅助，不经过真实 settings/ConfigForm/Loader。
- **文档诚实化与路径修正**：`using-superpowers/SKILL.md` 统一描述为单一总开关（删除分侧 when off 与复数 Toggles）；
  `diagnosing-superpowers` 等文档修正 7 处历史失效目录路径与本机盘符路径（`dsh-tools.md` 改为官方仓库 URL）；
  `CONTRIBUTING.md` 把 `check-same-name-priority-fs.mjs` 改为可选本机实测口径；
  `docs/compatibility.md`、`CONTEXT.md` 同步宿主事件与缓存/完整性/开关语义；README 补充语言自动模式与离线门禁的已知限制。
- **门禁从子串/正则升级为结构与 AST**：资源孤儿按真实引用解析的完整路径判定并接入 `verify.mjs` 失败出口；
  `require` 清单用 TypeScript AST 提取（支持无插值模板、括号、常量拼接、简单别名，动态实参报错）；
  样式回收契约用 AST 校验真实 `ctx.effect` 回调中的创建/标记/appendChild/disposer `.remove()`，
  删除 600 字符窗口与字符串剥注释；同步引擎未豁免块差异、缺失本地文件、正文假 token 与 fences 差异均改为真实失败。
- **npm dist-tag 规则收口（工作树既有改动记入）**：`-dsh.N` 演进线走 `dsh`，普通预发布（如 `-rc`/`-alpha`）走 `next`，
  仅正式版走 `latest`；`release.yml` 的主包与无 scope 变体包发布都显式使用计算出的标签。

### Fixed

- **Host 语言缓存**：`hostLanguage()` 只缓存可判定结果；settings 缺失或 `describe()` 抛错等未解析结果
  不缓存、下一次查询自动重算（settings 晚到或 describe 恢复无需事件）；`describe()` 成功且明确无偏好时
  仍缓存稳定 `undefined`，避免默认用户每轮重扫。
- **公开取消契约**：`SkillCatalog.getDefinition` 入口合并 `lifetimeSignal` 与 `signal` 并贯通入口检查、
  热重读与 catch，取消时保留自定义原因且不读盘。
- **完整性报告**：`verifyIntegrity().ok` 纳入 `isLastScanComplete()`，有界重扫耗尽后不再假绿；
  完整缺失根空目录仍健康。
- **事件监听收敛**：移除无过滤的全局 `skills/change` 监听，无关 provider 注册不再触发本插件全量重扫；
  磁盘变化继续由三键指纹自愈，自身开关/语言仍经 `loader/volatile-update`、`app-boot/config-reload` 失效。
- **客户端并发与修复状态**：同名重叠批量写入按名计数，只有所有持有操作结束才释放 pending；
  `repairing` 进入快照并驱动行开关/批量/语言/修复按钮禁用，重复修复给可见 `repairBusy`，
  修复在飞时普通写入被拒；pending 归零后自动清除瞬态 `repairBusy` 且不误清 `repairFailed`。
- **客户端脏语言**：继承层非 `zh/en` 语言不再锁定“跟随宿主”或宣称部署默认已设置；
  用户层非标准语言按未配置处理并显示修复入口（显式 `null` 仍算已配置覆盖）。
- **同步引擎假 PASS**：未豁免块行数/内容差异计入 fails，缺失本地文件与仅正文出现的 token 均报 issue，
  fences 有差异/块数不同即 `ok:false`，CLI `all` 不再对未豁免差异退出 0。
- **技能文档**：修正历史失效目录路径与 `$env:` 示例表述；孤儿门禁暴露的未链接引用改为真实 Markdown 链接/
  反引号引用，或在豁免文件中仍计数真实存在引用。
- **secret 文档守卫**：识别裸 `printenv`、`env` 全量输出、PowerShell `$env:`/`Env:` 读取与
  `2>/dev/null` 仅丢 stderr 的绕过；扫描范围扩到 `skills/` 下全部随包文本资产，脚本中的普通局部变量不误报。

### Removed

- 删除 `package.json` 的假 `lint` 脚本（`eslint ... || echo skipped` 会把未安装/失败吞成 exit 0）；
  项目未安装/未配置 eslint，不新增相关依赖。
- 删除无过滤的 `skills/change` 监听及其 disposer；删除 `contract.mjs` 中已无引用的字符串括号配平 helper
  与 `src/client.js` 中失效的 `hasLanguageField`。

### Security

- 手动浏览器验收脚本不再打印整份 `cordis.patch.yml`、其它插件条目或令牌，异常只输出不含 token 的基础地址/异常类型；
  路径参数必须为绝对路径且不得落在真实 `~/.dsh` 下，profile 必须位于一次性 `DSH_HOME/profiles` 下。
  真实 Chromium/隔离 Web 实例验收仍属手动边界，本次自动门禁未运行它们。
- secret 守卫与隔离守卫均补充正反例测试；把收尾摘要替换为整份 patch 输出的变异体会被同一脱敏断言抓红。

### Notes

- 自动语言模式读取宿主保存的 `locale` 偏好；宿主未保存偏好时，模型目录与 `/` 唤出栏的技能描述按英文取词，
  即使浏览器/系统界面回退为中文也不会切到中文描述。真正跟随浏览器活动语言需要后续把浏览器侧语言回传 Host。
- 自动门禁不启动真实浏览器或真实 DSH Web 实例；真实 DOM/React 渲染、真实 `app-boot/config-reload` 与 settings 派发
  仍需在一次性隔离实例上人工验收。手动模型探针只重放无继承层的 `disabled` YAML 子集。

## [8.1.9] - 2026-12-15

### Changed

- **`engines.dsh` 统一为 `>=0.3.0-0 <=0.3.99`，弃用 0.3.0 以下版本支持**：下界由
  `>=0.2.2-rc.1` 抬到 `>=0.3.0-0`，上界由精确钉点 `<=0.3.0-rc.3` 放宽为整条 0.3 线
  `<=0.3.99`。下界带 `-0` 是关键：官方当前最新发布为 `0.3.0-rc.2`，字面 `>=0.3.0`
  在宿主 `includePrerelease: true` 判定下会误拒 rc 线（已实测），而 `>=0.3.0-0` 表示
  放行 0.3.0 整条预发布线（alpha/rc/正式版）但仍拒绝一切 0.3.0 以下版本。
  用只读比较器在 `scripts/docs-sync.test.mjs` 中坚守该矩阵：接受
  `0.3.0-alpha.1`、`0.3.0-rc.1`、`0.3.0-rc.2`、`0.3.0`、`0.3.99`，拒绝
  `0.2.3-alpha.4`、`0.2.2-rc.5`、`0.3.100`、`0.4.0`。
- **peer 下限同步抬高**：`@deepseek-ai/dsh-skill` 由 `>=0.2.2-rc.1` 抬到 `>=0.3.0-0`
  （保持开放上界，上界门禁由 `engines.dsh` 承担）；`@deepseek-ai/schemastery`
  由 `^3.19.0` 抬到 `^3.20.0`（对齐宿主正式版基线）。`cordis` peer `^4.2.0`、
  `react` peer `^19.3.1` 本轮不动，与 0.3.0 系列基线一致。
- **文档与徽章同源同步**：`README.zh.md`、`docs/compatibility.md` 两处声明副本改新区间；
  徽章由 `scripts/update-badges.mjs` 从新声明推导为 `0.3.99`，映射逻辑无需改动
  （闭区间 `<=X` 分支优先级最高）；`scripts/update-badges.mjs` 注释示例同步为新区间形态。
- **门禁测试同步新语义**：`scripts/docs-sync.test.mjs` 的区间断言改为守 `<=0.3.99` 上界与
  `>=0.3.0-0` 下界，并拦下退回 0.2.x 下界的写法；语义矩阵改按上述接受/拒绝清单断言。

### Removed

- **清理 0.3.0 以下兼容残留（全仓逐字扫描后确认）**：`ctx.root` 字符串回退、裸 `JSX.Element`、
  `useRef` 无初值、`agents.register`、`rewind`、React 18/`18.2`、`"4.1.0"` 在 `src/`、`lib/`、
  `scripts/` 代码面命中均为 0（`useRef` 两处均已传初值，`src/client.js` 为手写 CJS 全程
  `React.createElement`、零 JSX）；`legacy`/`shim`/`fallback` 命中的均为既有领域契约
  （旧版开关表 `modelDisabled`/`userDisabled` 的拒绝校验、frontmatter 旧键名拒绝），与宿主版本无关，不动。
  `CHANGELOG.md` 历史段落不算残留，按惯例保留。

### Notes

- **开发依赖版本记录**：`devDependencies` 中 `@deepseek-ai/dsh-skill` 在 8.1.9 发布时为 `0.3.0-rc.1`。
  本仓使用 pnpm 布局（`pnpm-lock.yaml`），但当时本机无 pnpm/corepack，按纪律未用 npm 强行刷版，
  发布时锁文件仍为 rc.1。
  本轮代码面零改动（仅声明、文档、测试与徽章），rc.1/rc.2 的 `dsh-skill` API 无差异（见 8.1.8 核对结论）。
- 双包名分发不变：`@wenaixi/dsh-superpower` 与变体包 `dsh-superpower` 同源同版本，
  发版时由 `release.yml` 按既有流程双发。

## [8.1.8] - 2026-12-13

### Changed

- **`engines.dsh` 上界由宽松 `<0.3.0` 收紧为精确 `<=0.3.0-rc.1`**：新区间
  `>=0.2.2-rc.1 <=0.3.0-rc.1`。旧写法在宿主 `includePrerelease: true` 判定下会放行
  整条 0.3.0 预发布线，包括尚未验证的 `0.3.0-rc.2`；收紧后只支持到实测过的 rc.1。
  用宿主自身的 `evaluatePluginCompatibility` 实测：`0.2.2-rc.1`、`0.3.0-alpha.1`、`0.3.0-rc.1`
  判定接受，`0.3.0-rc.2`、`0.3.0`、`0.4.0-alpha.1` 判定拒绝。
  同步更新 `README.zh.md`、`docs/compatibility.md`、`CLAUDE.md` 三处副本与徽章。
- **对齐 DSH `0.3.0-rc.1`**：`@deepseek-ai/cordis` `4.2.0-alpha.4` → `4.2.0`、
  `@deepseek-ai/schemastery` `3.20.0-alpha.4` → `3.20.0`、
  `@deepseek-ai/dsh-skill` `0.3.0-alpha.1` → `0.3.0-rc.1`、
  `@deepseek-ai/cosmokit` `~1.10.0-alpha.4` → `~1.10.0`；peer 侧 cordis 区间同步为 `^4.2.0`。

### Fixed

- **补齐上一轮漏掉的 React 19 客户端运行时适配**：DSH `0.3.0-rc.1` 把浏览器侧运行时
  从 React 18 升到 React 19（宿主 `@deepseek-ai/dsh-client-ui-react@0.3.0-rc.1` 的
  `react` 与 `react-dom` 均为 `^19.3.1`，官方指引 `v0.2.3-alpha.2/react-19-client-runtime`
  明言不再支持 React 18），而本仓 `peerDependencies.react` 仍是 `^18.2.0`。
  现升到 `^19.3.1`，锁文件中的解析结果随之由 `react@18.3.1` 变为 `react@19.3.1`，
  避免安装期为满足旧 peer 拉入一份宿主并不提供的 React 18。
- **新增 React 运行时门禁 `scripts/react-runtime.test.mjs`**：现存 `checkClientArtifact`
  把 `react` 整个豁免在 require 放行集之外（宿主全局提供），所以 peer 写成任何版本都不会报红。
  新用例断言 `peerDependencies.react` 落在 `^19.3.1` 线，`react-dom`、dev 版 `react`、
  `@types/react`/`@types/react-dom` 若存在同样守，并断言 `lib/client.js` 确实 `require('react')`
  使声明不落空。可失败检验：把 peer 改回 `^18.2.0`，该用例立即报「主版本必须是 19」。
- **`scripts/docs-sync.test.mjs` 的上界断言改为守护精确语义**：原断言只检查「有 `<` 上界」，
  在没有 semver 依赖的前提下无法区分宽松与精确写法。现新增一支只够用的版本比较器，
  正向断言接受 `0.2.2-rc.1`、`0.3.0-alpha.1`、`0.3.0-rc.1`，反向断言拒绝
  `0.3.0-rc.2`、`0.3.0`、`0.4.0-alpha.1`，并直接拦下 `<0.3.0` 这类宽松写法。
  可失败检验：把 `engines.dsh` 改回 `>=0.2.2-rc.1 <0.3.0`，两条用例立即变红。

以下三条是本次升级的核对结论，Host 与 Client 两侧代码均无需改动：

- **`JSX.Element` 修法在本仓不适用（实测而非推断）**：`src/client.js` 是手写 CJS factory，
  全程 `React.createElement`，零 JSX 语法，且 `tsconfig.build.json` 已把它排除在 tsc 之外；
  全仓 `grep "JSX.Element"` 命中 0。`useRef` 均已传初值，无 `FC` 类型注解。本仓无 `react-dom`
  直接引用，故不新增该 peer；dev 版 React 与 `@types/react` 亦非构建必需（单测里 React 是沙箱 stub）。

- **`dsh-skill` API 零变化（逐字节实证）**：rc.1 相对 alpha.1 的 `src/index.ts`、`src/error.ts`、
  `lib/index.js`、`lib/types/index.d.ts`、`lib/types/error.d.ts` 与 `README.zh.md` 全部逐字节相同，
  仅 `package.json` 的版本号与 peer/deps 区间变化。`registerProvider` / `list` / `get` /
  `SkillCandidate` / `SkillDefinition` / `SkillProvider` 签名字段均未变。
- **cordis 与 schemastery 的正式版零破坏**：`4.2.0` 相对 `4.2.0-alpha.4`、`3.20.0` 相对
  `3.20.0-alpha.4`，全部源码与产物逐字节相同，只有 `package.json` 版本号变化。
- **官方升级指南唯一破坏面与本插件无关**：`docs/upgrade-guide/v0.3.0-alpha.1/` 只列
  `@deepseek-ai/dsh-client-ui-rewind` 移除（bundle、`ctx.rewind`、`rewind` Remote、撤回控件），
  本仓 `rewind` 命中数为 0。

## [8.1.7] - 2026-12-12

### Fixed

- 补齐缺失的客户端样式回收契约门禁：`SkillContractChecker.styleContractIssues` 此前只有测试用例、实现侧从未落地，
  导致 `npm test` 恒失败、`npm run verify` 第一步即红，样式回收契约完全没有机器防线。
- 删除 `checkClientArtifact` 里要求 `data-plugin-css` 的旧内联判据，改为委托上述唯一出口。
  此前同一契约存在两个互相冲突的出口：一个要求必须有 `data-plugin-css`、另一个禁止它正确实现，
  结果是正确代码被判失败、错误代码被判通过。
- 客户端 `require` 放行集剔除 `devDependencies`。开发期依赖在生产宿主里并不存在，
  放行它们等于让「产物 require 了只有开发期才有的包」通过门禁，后果是 client factory 加载失败、
  配置面板静默消失。

### Changed

- 样式注入与回收契约的标记改为宿主真实认的 `data-plugin` + `data-path` 一对属性，
  并在卸载时调用 `tag.remove()` 自行清理。宿主只回收自己 records 内的节点、不扫描 DOM。

## [8.1.6] - 2026-12-06

### Changed

- **`engines.dsh` 补上版本上限 `<=0.2.3-alpha.4`**：此前只有下限 `>=0.2.2-rc.1`，宿主升到
  0.3 系列时包管理器仍会判定为兼容，装上不兼容的版本却没有明确拒绝。现在区间为
  `>=0.2.2-rc.1 <=0.2.3-alpha.4`，与宿主闸门的 `includePrerelease` 判定一致。
- **README 安装段改为通用写法**：此前 9 处写死 `--profile web`，还带一个已经过期的
  版本号。现在统一为 `--profile <profile>` 占位符，并说明可替换为 `web`、`tui`、
  `headless` 或 `$DSH_HOME/profiles` 下任意自定义名；具体版本的安装方式单列一节。
- **DSH 徽章改为自动提取**：新增 `scripts/update-badges.mjs`，徽章文本由
  `engines.dsh` 推导（当前显示 `0.2.x`），避免同一仓库两个 README 徽章不一致。

## [8.1.5] - 2026-12-05

### Fixed

- **面板语言选择器读错层级，宿主切英文时面板仍按中文回退**：
  `useLocaleActive` 的选择器收到的是 `ConfigFormSnapshot`
  （`{status, value, revision, writable, ...}`），不是裸配置值。原代码直接读
  `v.preference`，该字段恒为 `undefined`，于是 `hostActive` 永远返回 `'zh'`，
  `langUnsetHint` 与技能可见性回退全部受影响。现先下钻到 `v.value`，取不到时
  再退回 `v` 本身，兼容两种形态。

- **`disabled` 整个字段类型坏掉时 `repairConfig` 永远修不好**：当 `disabled`
  是字符串/数组/数字（正是 `isConfigCorrupted` 判定为损坏的情形），旧代码进不去
  多数分支：`extractCleanDisabled` 对非对象返回空字典生成不出 `set`，
  `rawDisabled` 又因 `typeof !== 'object'` 生成不出 `unset`。结果 `ops` 恒为空，
  `repairConfig` 直接返回 false，配置永远停在损坏态，面板显示全开而磁盘仍是脏值。
  现在非 plain object 时显式 unset 整个字段，让 schema 默认值 `{}` 接管。

- **客户端产物门禁缺 `require` 比对**：宿主按 `dsh.client.inject` 收窄浏览器
  模块表；产物 require 了却没声明的包会让整个 client factory 加载失败、配置面板
  静默消失。这是真实发生过的缺陷，但原有门禁只检查语法、factory 形态、命名空间、
  样式、i18n、图标，唯独不查 require 与声明集合的关系。现新增第 (7) 段比对。

- **`KNOWN_SKILLS` 是三份技能清单里唯一没有门禁的**：`SKILL_CATALOG` 由
  build-client 守住、`EXPECTED_SKILL_COUNT` 由 verify 守住，唯独 `KNOWN_SKILLS`
  没有。它一旦落后于 `skills/`，读侧 `extractCleanDisabled` 会丢掉该技能的
  `disabled=true`（用户关不掉），判损坏侧又把「未知键」当坏配置 unset 掉
  （用户此前的禁用选择被静默擦除）。现 `verify.mjs` 新增第 3.5 段做集合相等比较。

### Changed

- **CI 改跑完整的 `pnpm verify`**：原来是 `pnpm test && verify.mjs &&
  check-skill-switches.mjs` 三段，但 `ci.yml` 只执行中间那段。配置自愈
  TC-R01..R08、客户端状态机 TC-01..TC-10、技能开关端到端实测全都不在 CI
  覆盖内——CI 绿的原因不是它们通过了，而是它们根本没跑。现改为 `pnpm verify`。

## [8.1.4] - 2026-12-04

### Fixed

- **配置自愈是死代码**：`repairConfig` 只被测试调用，产品 UI 路径从不触发。配置一旦
  被写坏，面板不会自愈，用户只能手动删文件。在面板挂载的 `useEffect` 里接一次自检
  调用（内部有 `_repairing` 重入锁，不会循环）。
- **宿主未就绪时自愈不补跑**：挂载瞬间若 `snap.writable` 为 false，`repairConfig` 会
  静默返回 false 且此后没有任何补跑时机。改为监听 `state.status`，首次进入 ready 时
  补一次，用 ref 防重复。
- **`form` 在 `whileServed` 之外取值**：与同函数内的 `localeForm` 不对称。若 `apply`
  执行时命名空间尚未 serve，`form` 会是 undefined 并被闭包永久捕获，面板长期不可用。
  移入回调内。
- **`dsh.client.inject` 缺 `@deepseek-ai/dsh-client-ui-primitives`**：`lib/client.js`
  依赖它但未声明，宿主收窄模块表后配置面板会静默消失。已补齐。

### Changed

- devDependencies 的 `@deepseek-ai/cordis` 从 `~4.1.0` 对齐到宿主运行版本
  `4.2.0-alpha.2`。代码只用 `import type`，无运行时风险。

## [8.1.3] - 2026-11-25

### Changed

- **cordis 4.2 兼容**：`@deepseek-ai/cordis` peer 区间由 `~4.1.0` 放宽为
  `>=4.1.0 <5.0.0`。`~` 前缀不跨 minor，DSH 0.2.3 系列携带 cordis 4.2 时该声明
  直接失效；新区间同时覆盖 4.1 与 4.2 两代。`@deepseek-ai/schemastery` 同步放宽为
  `>=3.19.0 <4.0.0`。`engines.dsh` 保持无上界（本项目既有契约：对宿主开放）。

## [8.1.2] - 2026-11-21

### Fixed

- **跨命名空间面板的空渲染**：设置页读取 `locale` 命名空间（由其它插件拥有）。
  直接 `configForms.get('locale')` 在未组合 owner 的部署里会渲染出一个永远空的
  语言选择器，用户看到「有控件但没用」。按官方契约改用
  `configForms.whileServed([superpowers, locale])` 包裹注册，owner 缺席时整页
  不出现痕迹。

## [8.1.1] - 2026-11-15

### Changed

- 兼容区间收敛为 `>=0.2.2-rc.1`，不带上界，与本人在其他插件上的约定保持一致。

## [8.1.0] - 2026-11-15

### Added

- 支持双包名同源发布。新增 `scripts/pack-variant.mjs`，在临时目录副本上改写包名、重建客户端产物并自检，产出无 scope 包名 `dsh-superpower` 的 tarball。发布流水线同时发布两个包名，版本同号。
- 包名占位符 `@@PACKAGE_NAME@@`：客户端产物里的模块 id 与包名常量改为构建期从 `package.json` 注入。宿主按安装后的包名逐字校验模块 id，此前的硬编码会让变体包注册失败。

### Fixed

- `task-brief` 识别中文任务标题。原实现只匹配英文 `Task N`，计划文件写成「## 任务 1」时返回 exit 3，让上层误判为缺任务。现放宽到 `Task|任务` 且数字前空格可选。

## [8.0.1] - 2026-11-14

### Changed

- `hostLanguage()` 抽成纯函数 `hostLanguageFrom(ctx)`。原实现用一个 `try` 包住 `ctx.get('settings')?.describe()`，把「服务不存在」（设计上的正常回退）与「describe() 自身崩溃」（真 bug）吞并成同一个 `undefined`。现在先判断服务与 `describe` 是否存在，`catch` 只保护调用本身。

### Fixed

- 删除构造函数里从未读写的两个字段 `_lastRawSnapshot` 与 `_lastKeyword`。

## [8.0.0] - 2026-10-17

### Changed

- 全面适配 DSH v0.2.1-rc.2：在 `package.json` 声明 `engines.dsh: >=0.2.0-rc.2 <0.3.0-0`，服从官方「第三方插件版本兼容性优先按 engines.dsh 判断」的新规范，拒绝旧版本。
- 核心依赖对齐 0.2.1-rc.2：`@deepseek-ai/cordis` 升至 4.0.5、`@deepseek-ai/schemastery` 升至 3.18.5、`@deepseek-ai/dsh-skill` 升至 0.2.1-rc.2。
- 技能契约对齐最新 `SkillCandidate` 与 `SkillDefinition` 规范：`SkillDocument` 与 `SkillCatalog` 提供 `resourceBase` 相对资源基准、`source: 'bundled'` 来源标记、`whenToUse` 路由引导与 `invocation` 控制策略；全链路透传 `AbortSignal`，异常捕获块优先识别并重抛 `AbortError`。
- 单开关切换操作从 3 条压缩为 1 条，批量控制压缩为纯 15 条原子操作，杜绝宿主 `revision` 乐观锁冲突与状态撕裂。

### Removed

- 移除废弃的历史双轨表 `modelDisabled` 与 `userDisabled`，配置结构收敛为单一 `disabled` 字典与三态 `language`。
- 移除 `SwitchPanelModel` 中的 `LEGACY_FIELDS`、`legacyActive` 与单开关操作时的 `legacyCarry` 继承逻辑。
- 移除每次写入尾部追加旧表 `unset` 的冗余操作。
- 配置中存在历史旧表时不再读取、不再继承。

## [7.7.2] - 2026-10-11

### Fixed

- 修复客户端 `useSyncExternalStore` 引用不稳定导致的界面卡死：前端控制器 `SwitchPanelModel` 引入事件驱动快照缓存，未发生状态跃迁时 `getSnapshot()` 返回严格恒等的对象引用，消除 React 18 判定外部存储变动而陷入的无限递归重渲染死循环；`updateScope` 补齐恒等守卫，禁止在 render 周期内无条件派发同步更新；组件顶层添加表单属性解构防空保护。
- 修复 Schemastery 跨端 `Schema.transform` 序列化硬伤导致配置通道不可用：`disabled` 与 `language` 还原为跨端原生的 `Schema.any().default(...).volatile()` 声明，解决 `schema.toJSON()` 丢失函数回调导致浏览器客户端校验抛出 `TypeError: callback is not a function` 的问题，配置表单恢复挂载。

## [7.7.1] - 2026-10-10

### Fixed

- 修复取消信号被误吞的脏状态漏洞：`src/catalog.ts` 的目录扫描循环与 `getDefinition` 补齐中止守卫并立即重抛，取消信号不再被当成「文档解析失败」记入错误列表或静默返回 `undefined`。
- 客户端构建改为先验后写：先校验技能清单漂移，零漂移才写入磁盘产物，再核验落地，杜绝源码清单漂移导致磁盘产物被提前脏覆盖。
- 解耦未直接消费的 import，重导出委托给 `export ... from`；`tsconfig.json` 开启 `noUnusedLocals` 与 `noUnusedParameters`，消除死代码。

## [7.7.0] - 2026-10-08

### Changed

- 客户端重构为深模块 `SwitchPanelModel`：将分散的 8 参 `submit` 函数、单批原子 ops 构造、旧表继承、`disposed` 守卫与错误堆栈输出收进深模块类，React 组件经 `React.useSyncExternalStore` 一行接入，蜕变为纯渲染器。
- 批量操作改为单次原子批处理：「全部开启」「全部关闭」「恢复默认」从 15 次并发写入重构为单次原子批处理。
- 语言切换升级为三段式选择器：中文、英文、跟随宿主自动；未配置时高亮跟随宿主并显示当前跟随的宿主界面语言，显式选择时锁定，选择跟随宿主时写 `unset` 清除锁定。
- 强化斜杠唤出与模型可见作用域说明：选择器上方新增独立标题说明仅切换「/」唤出时展示的技能介绍，技能正文保持英文原版不变。
- 移除面板中的元信息行 `spSwMeta`，配置面板更清爽。
- `package.json` 与 GitHub 仓库统一标准中英双语简介；`locale/zh.json` 与 `locale/en.json` 严格分立呈现。
- SkillCatalog 语言切换复用已解析的内存条目生成新快照，消除重复的磁盘 Markdown I/O。
- git 忽略补齐：新增编辑器残留、本地私有配置、Playwright 产物、`reports/` 以及 `undefined/`、`.local/` 兜底防复发。

### Fixed

- 修复 Windows 沙箱管道 EPERM 崩溃：契约检查改用 Node 原生 `node:vm` 纯内存编译解析，替代跨进程 `spawnSync`，不再触碰命名管道，免疫沙箱权限拦截。
- 修复冷读取语言丢失：`getDefinition` 自愈冷重读时透传归一化 `language` 参数，冷读与热读双语表现一致。
- 修复宿主语言缺省态缓存穿透：引入 `hostLanguageResolved` 布尔标志，消除 `undefined` 缺省态下每轮重复全量反射扫描 `settings.describe()` 的性能损耗。
- 修复取消信号吞没：`isDirModified` 优先重抛 `AbortError`。
- 消灭客户端静默失败：`submit` 错误处理分支补齐原生堆栈输出与控制台标记。
- 客户端 HMR 样式热更新覆盖：样式单例注入改为存在则更新 `textContent`、不存在才 `appendChild`。
- 修复浏览器端未配置态语言语义折叠：`readLanguage()` 缺项时保留 `undefined`，此前折叠为 `'zh'` 导致面板无法表达跟随宿主且与宿主侧三态撕裂。
- 宿主语言变更实时生效：Host 侧监听 `app-boot/config-reload` 事件，配置补丁应用后即时让目录与语言缓存失效并重扫。
- 修复客户端历史禁言表原子迁移：单技能开关操作时原子性将历史禁用项迁移写入新表 `disabled`，避免单次开关把历史禁用项误清空。
- SkillCatalog 增加并发重入屏障：合并并发重入扫描，杜绝并发查询时目录被反复清空导致的假重名与技能丢失。
- 补全 npm 发布白名单：`files` 数组补入 `README.zh.md`，修复发布后中文说明 404。
- 文档事实错误修正：README 删除不存在的 `dsh-tools.en.md` 引用、明确语言切换只改技能描述、两份 README 的版本沿革合并为一处指向 CHANGELOG 的入口；CONTEXT.md 修掉畸形列表、撞号与包体积旧口径；CONTRIBUTING.md 修掉过时口径与坏命令。

### Removed

- 移除 `docs/` 历史计划目录。
- 删除根目录 12 个历史 `*.tgz`、`undefined/temp/`、`.verify-shots/`、`.cache-repos/` 与已完工的 `.superpowers/` 账本，累计释放超过 56 MB。
- 移除 `SkillCatalog` 中从未被读取的死属性 `entriesByDir`、空展开、孤立未引用的 `optionalString` 函数与冗余的 `VolatileRef` 接口。
- 契约模块删除重构残留的孤儿注释与误留的重复校验实现。

### Changed

- README 保留上游开源项目链接引用，去除个人作者与协议声明，并追加对 `dsh-plugin-dev` 权威技能库的致谢。
- `dsh-tools.md` 工具映射按 DSH 0.2.0-rc.2 桌面版源码与运行时实测重写，修正文件观察策略、web 工具独立存在、workflow 工具需装配、ralph 默认禁用、cordis 工具只读检查等事实错误，并新增 41 个实测工具的完整目录、PTC/native 呈现模式、后台作业、装配三层模型。
- `using-superpowers` 的 Platform Adaptation 段同步：Task/Subagent 改为 subagent/subagent_fork，去掉对 workflow 的默认存在承诺。

## [7.5.8] - 2026-10-06

### Fixed

- 消灭语言切换静默失败：顶部语言栏增加对语言切换失败状态的显式渲染与控制台告警，底层写入失败、被拒或超时时红字实时告警，不再静默吞掉报错。
- 修复热更新表单失效假死：`submit` 回调输出明确控制台日志。

## [7.5.7] - 2026-10-06

### Fixed

- 修复 7.5.6 面板版本号显示错误：面板 meta 显示的版本号与包版本不一致，版本升至 7.5.7。
- 语言按钮增加可见说明文字，「仅切换技能描述，技能正文保持英文原版」，不只依赖 tooltip。

## [7.5.6] - 2026-10-06

### Changed

- 回退 7.5.5 的面板文案随语言切换：语言按钮只控制技能描述与按钮自身的显示语言，面板其余 UI 恢复跟随宿主界面语言。

## [7.5.5] - 2026-10-06

### Fixed

- 面板 UI 文案未随语言按钮生效：此前点击语言按钮只切换技能描述，面板自身的 UI 文案不变，看上去像没反应；改为面板内所有文案跟随语言按钮的生效语言。

## [7.5.4] - 2026-10-06

### Changed

- 7.5.3 发布时 npm 出现 staged-publish 冲突，两次并发发布同一版本导致元数据未落库，改用 7.5.4 重发，代码内容与 7.5.3 相同。

## [7.5.3] - 2026-10-06

### Fixed

- 修复语言按钮显示逻辑：按钮文案改用生效语言，而非原始偏好值。此前 `language` 未落盘时按钮错误显示「中文」，点击后永远显示「中文」，看起来像「点 English 无效」。

## [7.5.2] - 2026-10-06

### Changed

- 语言切换单按钮化：面板每行由「中文 / English」双按钮改为单个按钮，显示目标语言。
- 描述默认跟随宿主语言：`language` 字段缺失时技能描述语言跟随 DSH 宿主界面语言，宿主切语言描述跟着变；面板调过后固定为该语言。
- 语言按钮上移面板顶部，一次切换全部 15 个技能的描述语言。

## [7.5.1] - 2026-10-06

### Changed

- 技能正文统一为上游英文原版：每个技能单份 `SKILL.md`，frontmatter 同时声明英文 `description` 与中文 `description_zh`；删除全部 52 个 `SKILL.en.md` 与辅助 `.en.md`，文档链接改回 `.md`。
- 语言偏好只切换描述：`language` 偏好决定 `ctx.skills.list()` 与 `get()` 返回英文还是中文描述，正文恒为英文；面板「中文 / English」按钮同步更新。

## [7.5.0] - 2026-10-06

### Added

- 每个技能新增英文正文：`skills/<name>/SKILL.en.md` 以 obra/superpowers v6.4.2 英文原版为底稿做 DSH 专属化清理，与中文 `SKILL.md` 并存。
- 面板语言切换：每行新增「中文 / English」按钮，全局单一偏好 `language` volatile 字段，切换即改该技能的显示语言与模型加载正文语言；英文描述一律以 `Superpower Skill:` 开头。
- README 双语：README.md 改为默认英文，中文版移入 README.zh.md，两份文档顶部互跳。

### Changed

- 模型侧随语言偏好供电：`language` 偏好同时决定技能目录的 description 与模型加载正文的 content，`loader/volatile-update` 事件热刷新。

## [7.4.1] - 2026-10-06

### Fixed

- 修复面板每次开关操作都报「保存失败」、配置零写入的问题：`dsh-settings` 的写入闸门逐条校验操作路径是否落在 volatile 节点下，7.4.0 把两个旧字段去掉 `.volatile()` 后它们变成非 volatile 节点，整批写入里只要有一条 `unset` 指向旧字段就被整批拒绝；恢复两个旧字段的 `.volatile()` 声明后，`unset` 可以合法清掉旧字段。
- 面板 meta 区补「面板版本」标注：浏览器侧读不到 `package.json`，界面是判断安装版本的唯一现场，写死常量并在页头显示。

## [7.4.0] - 2026-10-05

### Removed

- 移除 brainstorming 随包可视化服务：`skills/brainstorming/scripts/` 整目录删除，含服务端、启动与辅助脚本与模板。宿主 `documentPreviews` 已内置 html 与 htm 预览并渲染为隔离 iframe，插件无需自建端口；预览中的点击不再回传给 agent，选择结果必须回到终端回复里，`visual-companion.md` 与 `SKILL.md` 均显式写明这一约束。
- 配置字段 `modelDisabled` 与 `userDisabled` 废弃：两者去掉 `volatile()` 后不再可写，面板只写 `disabled`；schema 声明保留，否则 profile 里的旧键会被直接丢弃；`readSwitches` 在 `disabled` 为空时取两旧表的并集，保证升级前的开关在用户第一次操作前继续生效。手动改过 `cordis.patch.yml` 的用户需要把值并入 `disabled`。

### Changed

- 每个技能从两个开关合并为一个：原先「模型可调用 / 用户可调用」两个语义重叠的开关合并为单个开关，关闭即两侧同时为 false；面板行布局改为标签在左、单开关在右；词条与提示合并。
- 开关状态收敛到单张禁言表：新增 `disabled` volatile 字典作为唯一写入目标，主写入与两条清理旧表的 `unset` 合进同一次 `mutate`，共享一个 revision 栅栏与一次持久化决策，不存在半迁移态。
- 修复客户端构建死锁：构建脚本原先在复制产物之前校验且把「src 与 lib 内容一致」也作为失败条件，产物一旦落后于源就永远无法重建；改为先复制再校验。

## [7.3.0] - 2026-10-04

### Fixed

- 修复技能快照对内容编辑失明导致长驻实例返回过期目录：快照复用判据从单一目录 mtime 升级为三键聚合指纹，目录 mtime、根级技能目录名集合、各 `SKILL.md` 的 mtime，任一变化即重扫；稳定场景仍只做一次 stat 与一次 readdir，不读文件内容。
- 修复裸调用守卫正则分支只匹配字母与连字符、真实 kebab 技能名全部逃逸的问题，两处正则统一为完整 kebab 形态。
- 修复客户端清单比对按索引比对隐含顺序一致假设的问题，改为按技能名建 Map 比对，只报真实内容差异。
- 修复手写括号配平器字符串分支错误导致配平失效的问题，改朴素边界加求值双保险。
- 修复聚合完整性校验漏判缺失技能：目录在而 `SKILL.md` 缺失时此前计入成功，现计入失败。

### Changed

- 技能总数魔法数收敛：`15` 导出为 `EXPECTED_SKILL_COUNT` 常量，新增或删除技能只改一处。
- `required` 存在性清单清理：删除恒真项与已被覆盖的技能路径，17 项收敛到 11 项。
- frontmatter 边界契约注释钉死：多 YAML 文档与 CRLF 单字符剥除的边界显式写入注释。
- review-sync 返回契约统一：移除数值型历史兼容分支，统一返回 `{ ok }`，总线只判 ok 定退出码。

## [7.2.1] - 2026-10-04

### Fixed

- 面板底部三个标注切语言不变：`provider`、`rank`、`source` 三个标签此前硬编码英文，宿主界面语言切到中文时仍是英文；并入中英词典，经官方 locale 注册表取词，随界面语言整体切换。

### Changed

- 固化面板语言边界：技能内容固定中文，不做技能级 i18n；面板 UI 文案全部双语。locale 文件与面板词典是两个独立通道，不合并。

## [7.2.0] - 2026-10-03

### Added

- 技能开关面板：DSH Web GUI 插件管理页里 `@wenaixi/dsh-superpower` 卡片的详情页，本包 15 个技能各有两个开关。关掉模型侧，技能不再进入模型可用目录，`skill` 工具调用被拒；关掉用户侧，不再出现在斜杠命令补全与命令行技能清单。面板另有全部开启、全部关闭、恢复默认三个批量操作，按名称或描述过滤的搜索框，以及 `provider`、`rank`、`source` 三个只读标注供排查同名覆盖。配色、字阶、圆角全部取自 DSH 语义令牌，深浅色随 `body[data-ds-dark-theme]` 自动切换。
- 本包升级为双面插件：新增 `src/client.js` 经构建脚本复制到 `lib/client.js`、`exports["./client"]` 与 `dsh.client` 声明；纯终端 profile 不加载浏览器半侧，宿主侧行为不变。
- 新增图标与插件卡片元数据：`icon.png` 肌肉手臂实心剪影，浅色深色底都可读；新增 `locale/en.json` 与 `locale/zh.json` 提供卡片标题与描述的中英文本；`exports` 放行 `./package.json` 与 `./locale/*.json`，否则卡片只剩包名，宿主读取插件元数据时把错误吞进 `meta.error`，安装与启动日志都看不到。
- 技能开关状态深模块 `src/switches.ts`：封装两个以技能名为键的禁言表的 volatile 解包与 `SkillInvocationPolicy` 覆盖。
- 开关状态落进 profile 配置：`Config` 新增 `modelDisabled` 与 `userDisabled` 两个 volatile 字典字段，写入 profile 的 `cordis.patch.yml`；开关经官方 `ctx.configForms` 通道读写，带乐观并发栅栏；宿主收到 `loader/volatile-update` 后刷新注册表缓存并广播 `skills/change`。技能仍保留在注册表中并继续占同名裁决权。

### Fixed

- 修复面板样式从未注入 DOM 的问题：`src/client.js` 中定义了 CSS 常量与类名，却没有任何代码把样式塞进页面，面板渲染成浏览器默认样式且不报错。修复时先按 `style[data-plugin-css]` 这个标记注入，事后核对宿主源码才发现该 API 并不存在——宿主（dsh-client-ui-renderer 的 document-styles.ts）认的是 `data-plugin(owner)` + `data-path(path)` 这一对属性，且只回收自己 records 内的节点、不扫描 DOM。现已改为真实标记对，并在卸载时调用 `tag.remove()` 自行清理。
- 修复三个批量按钮只作用于单侧的问题：「全部关闭」只写模型侧、「恢复默认」只清用户侧，与按钮文案承诺的「两侧」不符；「恢复默认」清的是本来就空的一侧，用户侧残值原样留着且 UI 上无法区分，只能翻配置文件发现；三个按钮统一作用于两侧。顺带修复 `submit()` 字段参数形态不一致导致批量路径静默失效的问题。

### Changed

- `@deepseek-ai/schemastery` 的 peer 与 dev 约束提升至 `^3.18.4`，该版本的类型声明包含 `.volatile()`。
- 新增开发依赖 `@deepseek-ai/cosmokit`，供端到端实录脚本按宿主同构方式构造与更新 volatile 引用。
- README 重写：去掉自述性说明与重复表述，命令块保持原样可复制，新增「卡片标题描述图标为空」的排查条目。

## [7.1.1] - 2026-10-02

### Fixed

- 修复同名优先级实测脚本在 pnpm isolated 布局下无法定位官方 provider：脚本原先只在 profile 的 `node_modules` 下查找官方文件系统技能包，而该包只存在于 dsh 安装本体的依赖树中；改为三级候选路径加兜底扫描，查找失败时列出全部已尝试路径，并指引改用自研桩对照脚本。

## [7.1.0] - 2026-10-02

### Added

- 提炼 `SkillCatalog` 深模块 `src/catalog.ts`：封装技能目录扫描、mtime 变更探测、不可变快照复用、热重读自愈回写与名称漂移校验，对外只暴露目录、定义与规范校验三个接口。
- 提炼 `SkillDocument` 深模块 `src/document.ts`：封装 BOM 消除、CRLF 归一化、YAML frontmatter 解析、调用策略校验与契约转换。
- 提炼 `SkillPriorityHarness` 测试基座，统一编排真实 Cordis 上下文隔离、正反顺序注册与胜出判定，两个同名裁决校验脚本精简超 40% 样板代码。
- 收敛上游同步复核为统一命令行总线 `scripts/review-sync.mjs`：三个碎片脚本转为轻量代理，一键双绿。
- 边界自检下沉至模块自身，校验脚本退化为纯声明式调度器。
- 全仓 10 个伴生脚本纳入 Shebang 与 LF 行尾的跨平台检查。

### Fixed

- 发布流水线幂等保护：tag 重推或 workflow 重跑时，命中已发布版本即跳过发布，避免假红；显式指定官方 npm registry，修掉 runner 镜像覆盖导致静默发布失败的问题。

## [7.0.1] - 2026-10-02

### Fixed

- 重新发布干净 tarball：`v7.0.0` tag 早于平台专属化改造，其 npm 包仍携带非 DSH 平台的参考文档；本版为专属化落地后的干净产物，升 patch 重发；`7.0.0` 因 npm 禁止卸载保留在 registry，已标注废弃，官方源 `latest` 已指向 7.0.1。

### Removed

- 平台专属化：仅支持 DSH，移除全部非 DSH 平台的参考文档与兼容层。删除 `using-superpowers/references/` 下 7 个非 DSH 工具映射文件、`anthropic-best-practices.md` 与 `writing-skills/examples/CLAUDE_MD_TESTING.md`；技能正文的平台适配小节固化为 DSH 原生工具规范；随包脚本移除外部平台探测分支；上游同步复核同步专属化，不再因缺失报错。
- 技能名与目录去掉 `superpower-` 前缀：14 个技能回归上游原名，`frontmatter.name`、目录名、全部正文引用同步更新；旧名 `skill("superpower-writing-plans")` 不再可用，改用 `skill("writing-plans")`。
- 全文符号清除：全部 15 个技能正文与辅助文档中的图形状态符号替换为 ASCII 标记，文档不再包含任何 emoji；核心专业术语回英文原词，句子仍为简体中文。

### Changed

- 同名技能优先级反转：官方注册表同层重名按 rank 从低到高裁决，本包优先级由 550 改为 10，低于官方项目与用户根和内置 bundled，任何与本包同名的本地技能或官方技能均不会覆盖本包。
- frontmatter `description` 统一加 `Superpower Skill：` 前缀标明技能来源。
- 同步上游 v6.4.2 内容：新增 `diagnosing-superpowers` 技能；`writing-plans` 改写为记录决策而非代码转写；`executing-plans` 重建为 Native 执行模式并配套新增脚本；`brainstorming` 先澄清需求再提方案；`requesting-code-review` 的 BASE_SHA 改用 `git merge-base`，reviewer 按「合理用户预期」判断规格未提及行为；`test-driven-development` 的 green 定义改为项目自己的全套测试命令；`subagent-driven-development` 同名 plan 独立工作区并支持控制器嵌套；`using-superpowers` 新增两个外部平台的工具映射参考。
- 依赖升级：`@deepseek-ai/dsh-skill` 升到 0.2.0-rc.2，`@deepseek-ai/cordis` 固定 4.0.4；peer 范围改为 `>=0.1.0-rc.1 <0.3.0-0`，DSH 0.2.0 系安装不再需要版本豁免。
- 修订历史变更记录中 peer 范围实测版本的过时陈述。

## [6.3.1] - 2026-08-23

### Changed

- 脱离上游独立演进：本仓库从 `-dsh.N` 预发布线转为正式版本线，首个正式版 v6.3.1；上游基准锁定 v6.3.0，后续同步上游变更时以 cherry-pick 方式合入并记录。

### Fixed

- 修正技能名引用与文档一致性：README 技能表补全技能名；外部平台与 DSH 工具映射文件的技能名统一加 `superpower-` 前缀；正文与流程图技能名引用带前缀；声明台词与注释中文化；目录名同步策略更新为 dsh.9 后口径并移除 AI 味尾句；CHANGELOG 补 release 链接；发布流水线 dist-tag 正则去基线硬编码。

## [6.3.0-dsh.10] - 2026-08-23

### Fixed

- `@deepseek-ai/dsh-skill` peer 范围改为显式预发布分支：原 `^0.1.1-rc.2` 只会放行一个版本，既有预发布构建会被静默排除，用户安装时触发解析冲突；改为覆盖全系列预发布与正式版的写法。

## [6.3.0-dsh.9] - 2026-08-23

### Changed

- 把 `skills/` 目录硬重命名为 `superpower-` 前缀：此前仅改了 frontmatter.name，目录仍为原 kebab，依赖 Provider 的「frontmatter 优先于目录名并 warn」逻辑；本次让目录名与 frontmatter.name 完全一致，消除列表警告与名称漂移校验风险，确保 `skill("superpower-writing-plans")` 等调用在启动快照与 HMR 缓存下稳定命中；同步更新残留的旧路径引用。

## [6.3.0-dsh.8] - 2026-08-23

### Fixed

- `cordis.patch.yml` 包名加引号：未加引号时 `dsh --dump-config` 报 YAML 缩进错误，因为 `@` 开头在 YAML plain scalar 中不合法；改为加引号，与其他插件保持一致。

## [6.3.0-dsh.7] - 2026-08-23

### Changed

- npm 包名统一为 `@wenaixi/dsh-superpower`：与同组其他插件保持一致的 scope。变更 `package.json#name`、新增 `publishConfig: { access: "public" }`，`cordis.patch.yml` 的 name 同步，README、发布流水线、源码注释与文档全量替换为 scoped 名。GitHub 仓库名不变。
- 旧名 `dsh-superpower` 废弃：发版后执行 `npm deprecate` 标注迁移，后续不再向该名发布新版本。

## [6.3.0-dsh.6] - 2026-08-22

### Fixed

- 修复 npm `latest` dist-tag 站位问题：当旧基础版被卸载后，npm 的「没有 latest 时回退到最高 semver 版本」默认行为会让最新发的预发布版抢占 `latest`；发布流水线在发布到 npm 之后新增「为 `-dsh.N` 系列打 `dsh` dist-tag」步骤，把 dsh 系列从 latest 抽离。

### Changed

- `CLAUDE.md` 新增「dist-tag 策略」节：明确 `-dsh.N` 系列为事实稳定演进线、显式打 dsh tag 与 npm 默认 latest 抢占的应对、发布流水线对应变更说明。

## [6.3.0-dsh.5] - 2026-08-22

### Changed

- 14 个技能统一加 `superpower-` 前缀，与上游 `obra/superpowers` 永久脱钩：`frontmatter.name` 由原 kebab 改为 `superpower-<kebab>`，目录名保持不变，Provider 不动；用户命令与模型调用均使用新名；上游同步策略写入 CONTRIBUTING 新增节。
- 从升级后所有调用方式都必须更新，旧名不再注册，`ctx.skills.get("brainstorming")` 返回 `undefined`。
- `dsh-tools.md` 与其余 references、README 技能清单中的示例同步改为 `superpower-<name>` 命名。

### Removed

- 移除上一版未发布时尝试的「28 条别名 candidate」方案：DSH 上游技能名规则拒绝冒号，前缀方案只能走 kebab-case 短横线。

## [6.3.0-dsh.4] - 2026-08-22

### Fixed

- 修复发布流水线中 CHANGELOG 提取正则的非法锚点：`\z` 在 JS 中退化为字面量，含字母 z 的末版正文被截断；改为定位标题行后手动切片到下一个版本标题，输出路径改为临时目录避免并发覆盖。
- 健壮性修正：frontmatter 解析去 BOM；目录列表的读取透传 `AbortSignal` 及时中断；技能正文读取补定位守卫、透传信号、中止错误直抛、非缺失错误记警告，并补全 frontmatter、名称漂移、调用策略非法的诊断。

## [6.3.0-dsh.3] - 2026-08-22

### Changed

- 复用 `dsh-skill` 官方技能名校验，移除本地正则；`providerName` 改为必填并拒绝保留名 `runtime`。
- `list` 与 `get` 尊重调用方的 `AbortSignal` 并及时抛出；重复技能名去重并告警；文件缺失记为调试信息、YAML 解析失败独立告警；解析函数不再静默吞错；移除 `import.meta.url` 静默降级，改为显式失败。
- `apply` 改用单一 `ctx.effect` 包裹 Provider 注册与技能变更监听，卸载时按序清理，HMR 无残留。
- `package.json` 新增 `prepare` 脚本，修复从 GitHub 直装时无构建产物的坑。

## [6.3.0-dsh.2] - 2026-08-22

### Changed

- README 安装示例默认主工作台由 demo 改为 web，并注明自动走 `dsh.bundle`、无需手动配置 `cordis.patch.yml`。

## [6.3.0-dsh.1] - 2026-08-22

### Fixed

- 修正 README 中「还没发布到 npm」等过时描述，改为 A、B、C、D 四路径安装说明。
- 因 npm 不允许同版本覆盖，后续文档等非功能修正改用 `-dsh.N` 预发布后缀递增。

## [6.3.0-dsh.0] - 2026-08-12

### Added

- 同步上游 v6.3.0 初始移植：新增 Devin CLI、Hermes Agent、Grok Build CLI 安装说明；brainstorming 仪式随任务分级；subagent-driven-development 控制器不再因非灾难性分歧阻塞、冲突预检写入账本、同构小任务批量派发、实现者与 reviewer 禁止再派生子 subagent、计划携带规格指针；分支收尾遇未提交内容时列出文件并询问；修复上游脚本 Windows 兼容问题。
- DSH 移植：插件入口实现 `SkillProvider`，`rank 550`，`providerName: superpowers`，技能目录可配置；14 个技能及 20 余辅助文档完整中文化，frontmatter.name 保持英文、description 译为简体中文，代码命令与路径不译。
- 新增 `skills/using-superpowers/references/dsh-tools.md`：外部平台工具到 DSH 的映射表。
- 声明 `dsh.bundle.patch`，`cordis.patch.yml` 单行挂载。

## 更早版本

上游 `v6.2.0` / `v6.1.x` / `v6.0.x` 等变更见上游仓库 Release Notes。上游 `package.json#version` 变更时，本仓库同步 bump。

[Unreleased]: https://github.com/Wenaixi/dsh-superpower/compare/v8.2.0...HEAD
[8.2.0]: https://github.com/Wenaixi/dsh-superpower/compare/v8.1.10...v8.2.0
[8.1.10]: https://github.com/Wenaixi/dsh-superpower/releases/tag/v8.1.10
[8.1.9]: https://github.com/Wenaixi/dsh-superpower/releases/tag/v8.1.9
[8.1.8]: https://github.com/Wenaixi/dsh-superpower/releases/tag/v8.1.8
[8.1.7]: https://github.com/Wenaixi/dsh-superpower/releases/tag/v8.1.7
[8.1.6]: https://github.com/Wenaixi/dsh-superpower/releases/tag/v8.1.6
[8.1.5]: https://github.com/Wenaixi/dsh-superpower/releases/tag/v8.1.5
[8.1.4]: https://github.com/Wenaixi/dsh-superpower/releases/tag/v8.1.4
[8.1.3]: https://github.com/Wenaixi/dsh-superpower/releases/tag/v8.1.3
[8.1.2]: https://github.com/Wenaixi/dsh-superpower/releases/tag/v8.1.2
[8.1.1]: https://github.com/Wenaixi/dsh-superpower/releases/tag/v8.1.1
[8.1.0]: https://github.com/Wenaixi/dsh-superpower/releases/tag/v8.1.0
[8.0.1]: https://github.com/Wenaixi/dsh-superpower/releases/tag/v8.0.1
[8.0.0]: https://github.com/Wenaixi/dsh-superpower/releases/tag/v8.0.0
[7.7.0]: https://github.com/Wenaixi/dsh-superpower/releases/tag/v7.7.0
[7.5.8]: https://github.com/Wenaixi/dsh-superpower/releases/tag/v7.5.8
[7.5.7]: https://github.com/Wenaixi/dsh-superpower/releases/tag/v7.5.7
[7.5.6]: https://github.com/Wenaixi/dsh-superpower/releases/tag/v7.5.6
[7.5.5]: https://github.com/Wenaixi/dsh-superpower/releases/tag/v7.5.5
[7.5.4]: https://github.com/Wenaixi/dsh-superpower/releases/tag/v7.5.4
[7.5.3]: https://github.com/Wenaixi/dsh-superpower/releases/tag/v7.5.3
[7.5.2]: https://github.com/Wenaixi/dsh-superpower/releases/tag/v7.5.2
[7.5.1]: https://github.com/Wenaixi/dsh-superpower/releases/tag/v7.5.1
[7.5.0]: https://github.com/Wenaixi/dsh-superpower/releases/tag/v7.5.0
[7.4.1]: https://github.com/Wenaixi/dsh-superpower/releases/tag/v7.4.1
[7.4.0]: https://github.com/Wenaixi/dsh-superpower/releases/tag/v7.4.0
[7.3.0]: https://github.com/Wenaixi/dsh-superpower/releases/tag/v7.3.0
[7.2.1]: https://github.com/Wenaixi/dsh-superpower/releases/tag/v7.2.1
[7.2.0]: https://github.com/Wenaixi/dsh-superpower/releases/tag/v7.2.0
[7.1.1]: https://github.com/Wenaixi/dsh-superpower/releases/tag/v7.1.1
[7.1.0]: https://github.com/Wenaixi/dsh-superpower/releases/tag/v7.1.0
[7.0.1]: https://github.com/Wenaixi/dsh-superpower/releases/tag/v7.0.1
[6.3.1]: https://github.com/Wenaixi/dsh-superpower/releases/tag/v6.3.1
[6.3.0-dsh.10]: https://github.com/Wenaixi/dsh-superpower/releases/tag/v6.3.0-dsh.10
[6.3.0-dsh.9]: https://github.com/Wenaixi/dsh-superpower/releases/tag/v6.3.0-dsh.9
[6.3.0-dsh.8]: https://github.com/Wenaixi/dsh-superpower/releases/tag/v6.3.0-dsh.8
[6.3.0-dsh.7]: https://github.com/Wenaixi/dsh-superpower/releases/tag/v6.3.0-dsh.7
[6.3.0-dsh.6]: https://github.com/Wenaixi/dsh-superpower/releases/tag/v6.3.0-dsh.6
[6.3.0-dsh.5]: https://github.com/Wenaixi/dsh-superpower/releases/tag/v6.3.0-dsh.5
[6.3.0-dsh.4]: https://github.com/Wenaixi/dsh-superpower/releases/tag/v6.3.0-dsh.4
[6.3.0-dsh.3]: https://github.com/Wenaixi/dsh-superpower/releases/tag/v6.3.0-dsh.3
[6.3.0-dsh.2]: https://github.com/Wenaixi/dsh-superpower/releases/tag/v6.3.0-dsh.2
[6.3.0-dsh.1]: https://github.com/Wenaixi/dsh-superpower/releases/tag/v6.3.0-dsh.1
[6.3.0-dsh.0]: https://github.com/Wenaixi/dsh-superpower/releases/tag/v6.3.0-dsh.0
