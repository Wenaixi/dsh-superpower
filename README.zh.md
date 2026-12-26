# dsh-superpower

[English](./README.md) | [中文](./README.zh.md)

[![npm](https://img.shields.io/npm/v/@wenaixi%2Fdsh-superpower?label=npm)](https://www.npmjs.com/package/@wenaixi/dsh-superpower)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE)
[![DSH](https://img.shields.io/badge/DSH-0.4.x-7c3aed)](https://github.com/deepseek-ai/deepseek-harness)
[![Node](https://img.shields.io/badge/node-%5E24.22.3%20%7C%7C%20%3E%3D26.13.1-5FA04E)](https://nodejs.org)
[![pnpm](https://img.shields.io/badge/pnpm-%3E%3D11-F69220)](https://pnpm.io)

<img src="./icon.png" alt="@wenaixi/dsh-superpower" width="128" height="128">

[obra/superpowers](https://github.com/obra/superpowers) 的 DSH 移植版。15 个技能注入 `ctx.skills`，装上就能用；技能正文是上游英文原版（按 DSH 适配），技能名保持上游英文原名，面板可切换每个技能在模型目录与斜杠（`/`）唤出技能栏中**描述**的中英文。

## 安装

需要 dsh 本体（`>=0.4.0-alpha.1 <=0.4.99`，安装命令：`npm i -g @deepseek-ai/dsh`），Node 与 pnpm 的版本要求见上方徽章。下面用 `<profile>` 作为 profile 名占位，可换成 `web`、`tui`、`headless` 或 `$DSH_HOME/profiles` 下的自定义名。

Windows 用户注意：`subagent-driven-development` 与 `executing-plans` 两个技能的辅助脚本（`sdd-workspace`、`task-brief`、`review-package`、`task-start`、`task-done`）是 bash 脚本，需要安装 Git Bash（或其它 POSIX shell）并保证 `bash` 在 `PATH` 里；否则 Windows 上的 DSH 会话只有 pwsh，第一次调用脚本就会失败。

```bash
# A — npm（推荐，自动装最新）
dsh plugin --profile <profile> add @wenaixi/dsh-superpower

# A2 — 无 scope 包名，同版本同代码
dsh plugin --profile <profile> add dsh-superpower

# B — GitHub 直装（绕过镜像延迟）
dsh plugin --profile <profile> add github:Wenaixi/dsh-superpower

# 验证（两个包名都适用）
dsh --profile <profile> --dump-config | grep -A2 superpowers
# # == @wenaixi/dsh-superpower（或 dsh-superpower） / - id: superpowers

dsh --profile <profile>  # 进会话，技能自动可用
```

要锁版本就在包名后加 `@<version>` 或 `#v<version>`（具体版本以 `npm view @wenaixi/dsh-superpower version` 当前发布为准）。

> **包名说明**：`@wenaixi/dsh-superpower`（带 scope）与无 scope 的 `dsh-superpower` 同源同版本发布（同一份源码、同一版本号），装其中一个即可。不要同时安装：两者共享同一个 `cordis.patch.yml` 条目 id（`superpowers`），同一 profile 装两个会让后一层遮蔽前一层。


本地开发或离线安装：

```bash
git clone https://github.com/Wenaixi/dsh-superpower && cd dsh-superpower
pnpm install && pnpm verify && pnpm typecheck   # 完整离线门禁
dsh plugin --profile <profile> add ./                           # 本地路径安装
pnpm pack && dsh plugin --profile <profile> add ./wenaixi-dsh-superpower-*.tgz

# 更新 / 卸载（用你安装时选的那个包名）
dsh plugin --profile <profile> add <package>
dsh plugin --profile <profile> remove <package>
```

## 是什么

一套工程纪律：先设计，再把计划切成可校验的小步，然后测试驱动，调试时先找根因，收尾前必须跑验证命令。技能正文是上游英文原版，frontmatter 同时声明英文 `description` 与中文 `description_zh`，面板的语言开关只决定模型与用户看到哪一份描述，不改正文。

装在 `dsh.bundle` 里，除 profile 的 `cordis.patch.yml` 配置（开关与语言偏好）外不写任何文件，卸载干净，HMR 会自动重建。

## 包含技能

| 技能 | 什么时候用 |
|---|---|
| `using-superpowers` | 每次会话开头，先查有没有该用的技能 |
| `brainstorming` | 新功能动手前，把需求和设计问清楚 |
| `writing-plans` | 设计定了，拆成一项一项能验证的任务 |
| `using-git-worktrees` | 需要和当前工作区隔离 |
| `executing-plans` | 在当前会话里亲自把计划跑完 |
| `subagent-driven-development` | 计划里有多件独立的事，交给 subagent 分头做 |
| `dispatching-parallel-agents` | 两件以上互不依赖的事并行分发 |
| `test-driven-development` | 先写测试再写实现 |
| `systematic-debugging` | 出了 bug，先定位根因再改 |
| `verification-before-completion` | 说「完成」之前必须跑验证命令 |
| `requesting-code-review` | 任务做完、发 PR 前求评审 |
| `receiving-code-review` | 收到评审意见，先技术核实再改 |
| `diagnosing-superpowers` | 会话出问题或成本异常时定位原因 |
| `finishing-a-development-branch` | 决定合并、发 PR 还是留着分支 |
| `writing-skills` | 新建或改技能 |

工具映射（`Bash` 到 `pwsh`、`Read/Write` 到 `fs` 等）在 `skills/using-superpowers/references/dsh-tools.md`。

### 同名技能谁生效

官方注册表在同一层内重名时按 `rank` 从小到大裁决。本包 rank 是 10，比同层的 `dsh-skill-filesystem` 项目级和用户级（100–500）以及官方内置 bundled（600）都小。跨层时最近层直接胜出，rank 只在同层内参与比较：preset 层（项目/用户技能、preset 内置技能）的同名技能会遮蔽本包这份。

## 技能开关与语言偏好

插件管理页里点开「Superpowers 技能套件」（`@wenaixi/dsh-superpower`；无 scope 的 `dsh-superpower` 显示同一标题）卡片，详情页底部就是开关面板。每个技能一个开关，关掉即两侧同时不可见：

- 模型不再在可用技能目录里看到它，`skill` 工具调用也会被拒；
- 你也没法再从斜杠命令补全或命令行技能清单里调它。

面板上方还有全部开启、全部关闭、恢复默认三个批量操作和一个搜索框。

- 拨动后立即生效，模型的下一轮对话就能看到新目录；当前这一轮不受影响。
- 状态写在 profile 的 `cordis.patch.yml` 的 `disabled` 与 `language` 字段中，跟着 profile 一起备份迁移，重装插件不丢。
- 只影响本包这 15 个技能，不碰官方和第三方插件提供的技能。
- 语言切换：面板顶部（说明文案之下）提供「中文 / English / 跟随宿主（自动）」三段式选择器（前两项固定，第三项随宿主界面语言本地化，英文界面下显示 `Follow host (auto)`），一次切换全部 15 个技能描述（英文 `description` 与中文 `description_zh`）的显示语言，即模型目录与斜杠唤出技能栏里看到的描述文本；技能名与正文都不变。控件只影响 `Superpower Skill:` 后面的文本：面板其余 UI（标题、批量按钮、搜索框、提示）跟随宿主界面语言，技能正文恒为英文原版。两种描述分别以 `Superpower Skill: ` / `Superpower Skill：` 开头。未设置时描述跟随宿主界面语言（宿主未设置语言时默认使用英文），并显示提示；显式选择中文或 English 后锁定，选择「跟随宿主（自动）」即可清除显式选择。偏好保存在 profile 的 `language` 字段中（没有显式选择时为空）。


## 使用

```
「帮我做 XXX」  → brainstorming → writing-plans → subagent-driven-development
「修这个缺陷」  → systematic-debugging
「帮我评审」    → requesting-code-review
「刚才会话出问题了」 → diagnosing-superpowers
```

校验：`await ctx.skills.list({cwd})` 应该返回 15 条 `provider: superpowers`。

## 开发

```bash
# 完整离线门禁：构建、全部 scripts/*.test.mjs、verify.mjs、技能开关探针、
# 同名裁决自研桩与会话目录更新探针
pnpm verify
pnpm typecheck                 # tsc --noEmit（verify 不含类型检查）
pnpm run test:unit             # 不重建，直接对现有 lib/ 跑测试的快速回路

# 可选：加载官方 @deepseek-ai/dsh-skill-filesystem 做同名优先同层实测
#   该包不在 profile 的直接依赖里，脚本会依次尝试 profile 入口、pnpm store
#   内 .pnpm 真实目录、全局 dsh 本体三处候选路径。
#   本机没装 dsh（比如纯 CI）时，pnpm verify 里的自研桩脚本做等价验证。
node scripts/check-same-name-priority-fs.mjs

# 可选：上游同步全量复核（deep + tokens 双绿，需要 SP_UPSTREAM 指向上游 skills/）
SP_UPSTREAM=../superpowers/skills node scripts/review-sync.mjs

dsh --profile <profile> --dump-config  # 断言 "- id: superpowers"
```

直接 `import lib/` 的用例跑的是构建产物；改过 `src/` 后请走 `pnpm verify`（会先构建），不要只跑 `pnpm run test:unit` 对着旧产物得出假绿。

### 浏览器端验证

可选，需要本机装好 dsh 以及 `scripts/browser/requirements.txt` 固定声明的 Python 包（Playwright + PyYAML）：

```bash
python -m pip install -r scripts/browser/requirements.txt
python -m playwright install chromium
```

这仍是本地手动验收，不在 `pnpm verify` 或 CI 自动链内。必须在隔离实例（一次性 `DSH_HOME` + 只装 dsh-base、dsh-web-app 与本插件的独立 profile）上跑，显式传入 `DSH_VERIFY_ISOLATED=1`，不要装在真实 web profile 上。脚本在启动浏览器前会拒绝 3080、非回环地址与真实 `~/.dsh` 路径。两个脚本只做验证，地址和路径都从命令行传；浏览器可执行文件默认用 Playwright 自带的 Chromium，可用 `--chrome <路径>` 或环境变量 `CHROME_PATH` 覆盖。访问令牌只从环境变量 `DSH_WEB_TOKEN` 读取，绝不进 argv。输出只含本插件的脱敏摘要，不打印整份 patch 或令牌：

| 脚本 | 验什么 |
|---|---|
| `scripts/browser/verify-switch-ui.py` | 真机 Web UI 里点开插件卡片，逐个拨开关、点批量按钮、搜索过滤，再回读 `cordis.patch.yml` 确认落盘 |
| `scripts/browser/verify-model-perception.py` | 四阶段 disabled 开关 YAML 重放辅助：子 Node 进程读取 `cordis.patch.yml` 并重放给真实 `SkillRegistry`，再逐行比对 UI 显示与宿主目录 |

```bash
# 1. 在隔离 profile（一次性 DSH_HOME，见 docs/compatibility.md）上起 Web 服务，记下启动日志里的 token
dsh --profile <profile> --no-open --port 3199

# 2. 上面启动的 profile 在一次性 DSH_HOME 下
PROFILE_DIR="$DSH_HOME/profiles/<profile>"

# 3. 面板全量操作（令牌只走环境变量）
DSH_VERIFY_ISOLATED=1 DSH_WEB_TOKEN=<token> python scripts/browser/verify-switch-ui.py \
  http://127.0.0.1:3199 .verify-shots "$PROFILE_DIR/cordis.patch.yml" .verify-shots/expected.json

# 4. UI 与宿主的四阶段闭环
DSH_VERIFY_ISOLATED=1 DSH_WEB_TOKEN=<token> python scripts/browser/verify-model-perception.py \
  http://127.0.0.1:3199 "$PROFILE_DIR" "$PROFILE_DIR/cordis.patch.yml" .verify-shots
```

模型探针边界：仅覆盖无继承层（base）的简单 profile 与 `disabled` 开关流程；模型侧不经过真实运行实例的 settings、ConfigForm、Loader 或热重载，也不覆盖语言切换与修复按钮。它是手动辅助工具，不是发布门禁；建议设置 `VERIFY_EXPECTED_PLUGIN_ROOT=<仓库根>` 拒绝 profile 里旧构建/旧发布包。继承层、语言与修复语义仍需另在隔离 Web 实例验收。

`expected.json` 是 15 个技能名的数组，用来断言 UI 行序和 `skills/` 目录一致（写到上面命令实际读取的位置）：

```bash
mkdir -p .verify-shots
node -e "import('./lib/superpowers.js').then(async m=>{const c=await m.SkillCatalog.fromDirectory('skills');require('fs').writeFileSync('.verify-shots/expected.json',JSON.stringify(c.verifyIntegrity().entries.map(e=>e.document.name)))})"
```

截图与 `expected.json` 落在 `.verify-shots/`，已在 `.gitignore` 里。

### 已知限制

- 语言「跟随宿主（自动）」读取宿主保存的 `locale` 偏好。宿主没有保存语言偏好时，描述一律按英文取词，即使浏览器或系统界面回退为中文；插件当前拿不到浏览器的活动语言。
- 自动门禁是离线的，不启动真实浏览器或真实 DSH Web 实例；真实 DOM/React 渲染与真实的 `app-boot/config-reload`、settings 派发仍需按上文在隔离实例上人工验收。模型探针只重放 `disabled` 配置子集，不覆盖继承层、语言切换与修复按钮。

## 目录

```
src/superpowers.ts  # 插件入口，SkillProvider rank 10
src/catalog.ts      # SkillCatalog：技能编目、三键聚合指纹探测、快照复用、规范自检
src/document.ts     # SkillDocument：frontmatter 解析、契约转换、内建 selfTest
src/switches.ts     # 技能开关：禁言表解包与 invocation 覆盖，内建 selfTest
src/client.js       # 浏览器半侧：插件卡片详情页的单开关面板，手写 CJS factory
skills/             # 15 个技能正文与资源
lib/                # 已提交的构建产物，GitHub 直装免构建
locale/             # 插件卡片的标题与描述（中英）；面板 UI 经官方 locale 注册表双语切换
icon.png            # 插件卡片、README 顶部、GitHub 头像共用
scripts/            # 门禁、同名裁决实测、开关实测、上游同步复核、浏览器验证
scripts/build-client.mjs      # 复制客户端产物后校验内联清单与 skills/ 目录一致
scripts/lib/contract.mjs         # 技能内容契约治理，规则全内聚在这一处
scripts/lib/sync-engine.mjs      # 上游同步引擎，返回结构化 diagnostics
scripts/lib/harness-common.mjs   # 两个同名裁决实测脚本的公共骨架
scripts/lib/client-manifest.mjs  # 内联清单与 skills/ 的漂移判定
scripts/lib/sync-common.mjs      # 同步复核共享原语：归一化、代码块切分、目录遍历
```

## 更新日志

版本沿革与逐版变更记录在 [CHANGELOG.md](./CHANGELOG.md)，新版本在前，每个版本一段。

## 常见问题

**装完 404 或者版本不对？** 换 GitHub 形式安装，或者加 `--registry https://registry.npmjs.org` 走官方源。不需要配置白名单。查最新版本用 `npm view @wenaixi/dsh-superpower --registry https://registry.npmjs.org`。

**卡片标题、描述或图标是空的？** 根因通常是 `package.json` 的 `exports` 没放行 `./package.json` 和 `./locale/*.json`，或者 `icon` 指向了包外的绝对路径。`node scripts/verify.mjs` 会把这两类问题连同 `files` 是否放行图标一起断言掉。

## 协议

MIT，详见 [LICENSE](./LICENSE)。

## 贡献

Issue 和 PR 都欢迎。详见 [CONTRIBUTING.md](./CONTRIBUTING.md)。

## 致谢

- 上游 [obra/superpowers](https://github.com/obra/superpowers)
- [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的三角色插件架构
- [dsh-plugin-dev](https://github.com/Wenaixi/dsh-plugin-dev) 提供的 DSH 插件开发规范、架构参考与真机验收工程方法
