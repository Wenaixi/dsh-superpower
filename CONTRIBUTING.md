# 贡献指南

本项目是 [obra/superpowers](https://github.com/obra/superpowers) 的 DSH 移植版。改动时同时顾着两头：跟上上游，以及贴合 DSH。

## 基本原则

- **同步上游**：技能名与目录名直接用上游原名，与上游当前 `main` 对齐；整批同步过的版本记录在 `CHANGELOG.md`，之后上游出新版本按需 cherry-pick 合入并记录。
- **正文恒英文**：每个技能单份 `SKILL.md`，正文是上游英文原版（DSH 专属化）。frontmatter 同时声明英文 `description` 与中文 `description_zh`，门禁断言两条描述各带自己的 `Superpower Skill:` 前缀。代码、命令、路径、变量名保持原文不译。
- **i18n 边界**：面板 UI 文案必须走 `zh`/`en` 词典与 `t()` 取词，禁止渲染路径裸字符串。技能语言选择器只切技能描述；面板其余 UI 与选择器文案（`中文` / `English` 固定，自动项随宿主本地化）都跟随宿主界面语言，不随技能描述语言变化。
- **不引自建服务**：插件与技能正文不提供 HTTP / WebSocket 服务。可视化协作走宿主官方文档预览，配置写入走官方 `configForms` 通道。
- **配置字段**：开关状态只落在 `disabled` 一张 volatile 表上。历史旧表已从 schema 移除：外部传入时严格忽略、不回退合并、不产生 `unset`；`disabled` 是唯一事实源。
- **DSH 标准**：插件入口遵循 `dsh-plugin-dev` 的约定：`inject` 声明依赖、`Schemastery Config` 配默认值、副作用一律包在 `ctx.effect` 里、`waterfall` 记得调 `next()`。
- **失败要响亮**：frontmatter 非法时只跳过那一个技能并 `warn`，不静默吞错。

## 开发流程

```bash
pnpm install
pnpm build        # tsc -p tsconfig.build.json -> lib/
pnpm typecheck    # tsc --noEmit
node scripts/verify.mjs
dsh --profile demo --dump-config   # 应看到 "# == @wenaixi/dsh-superpower"
```

## 提交 PR

1. Fork 后从 `main` 切分支：`feat/xxx`、`fix/xxx` 或 `chore/sync-upstream-vX.Y.Z`。
2. 小步提交，一个技能或一篇文档一个 commit，信息用简体中文、动词开头。
3. 提交前跑一遍 `pnpm verify && pnpm typecheck`，全绿再推。
4. PR 描述写清：关联的上游版本、改动范围、有没有动到 `rank` / `providerName` / `skillDir`。
5. 改到技能正文的话，说明 DSH 专属化（去图形符号、改写非 DSH 平台引用、补 DSH 小节）与工具映射是怎么处理的。

## 开发与发布流程

### 环境要求

| 工具 | 版本 | 说明 |
|---|---|---|
| Node | `^24.22.3 || >=26.13.1` | 与 CI 一致（`engines.node` 声明同上；宿主 DSH 本身即要求该区间） |
| pnpm | `>=11` | 两个 workflow 都写 `pnpm/action-setup@v4` + `version: 11`，锁文件是 `lockfileVersion: 9.0`（pnpm 11 可读）。DSH 本体面向 pnpm 11+（`nodeLinker: isolated` 符号链接隔离 + `allowBuilds` 构建审批），pnpm 10.x 在依赖较多的 profile 上处理依赖图会抛 `FATAL ERROR: invalid array length`，与内存无关 |
| dsh | 最新 | `npm i -g @deepseek-ai/dsh` |

### 本地质量门禁（提交前必须全绿）

```bash
pnpm install
pnpm verify         # 统一门禁：pnpm test（build + scripts/*.test.mjs 全量用例）
                    #   + verify.mjs + check-skill-switches.mjs
                    #   + check-same-name-priority.mjs（同名裁决自研桩）
                    #   + verify-session-catalog-update.mjs
pnpm typecheck      # tsc --noEmit（verify 不含类型检查）
pnpm pack --dry-run # 打包清单
```

`pnpm verify` 与 `pnpm typecheck` 都是提交前的必过项。`pnpm verify` 覆盖 `package.json` 里 `test` 与 `verify` 链路的全部内容，新增的 `scripts/*.test.mjs` 由 glob 自动纳入；不要在文档里逐个点名测试文件，也不要绕过统一 runner 单独跑某一个测试。

需要外部条件、不在提交前必过之列的脚本：

```bash
# 可选：上游同步全量复核（deep + tokens 双绿，需 SP_UPSTREAM 指向上游 skills/ 目录）
node scripts/review-sync.mjs

# 可选：同名裁决实测二（需本机全局 dsh 与官方 filesystem provider；
# 纯 CI 不要求，官方 provider 自动接入暂未实现）
node scripts/check-same-name-priority-fs.mjs

# 可选：真实浏览器验收（需 Python Playwright + PyYAML，见下文隔离实例验收）
```

`check-same-name-priority-fs.mjs` 需本机全局 dsh 与官方 filesystem provider，缺官方包会明确非零退出；无外部依赖的自研桩 `check-same-name-priority.mjs` 已在 `pnpm verify` 内，任何环境都可跑。

`pnpm verify` 还包含会话目录更新实证探针（`scripts/verify-session-catalog-update.mjs`，官方 `@deepseek-ai/dsh-tool-skill` 已声明为 devDependency，缺件即非零失败）与 `check-skill-switches.mjs` 的真实 `SkillRegistry` + 官方 Loader volatile 派发场景（场景 9）；场景 1–8 为 handler/缓存级覆盖，真实 `app-boot/config-reload` 与 settings 派发仍需隔离 Web 实例验收。

### 静态门禁测不到的部分：隔离实例验收

宿主的语义门禁只有真机能触发：Settings 的 volatile 路径校验、写入批次的原子性、客户端产物的长缓存与 rev。这三条一旦回归，静态断言与端到端脚本照样全绿，而真实拨一次开关就会失败。

改动面板版式、配置字段或客户端产物后，开一个隔离实例（只装 `dsh-base` + `dsh-web-app` + 本插件）并跑一遍：

```bash
# 一次性目录，绝不指向真实 ~/.dsh；Windows 在 Git Bash 里同样适用
export DSH_HOME=/tmp/dsh-verify-$(date +%s)
test "$DSH_HOME" != "$HOME/.dsh" || { echo "refusing to touch the real ~/.dsh"; exit 1; }

dsh plugin --profile verify add @deepseek-ai/dsh-web-app
dsh plugin --profile verify add file:<绝对路径>/wenaixi-dsh-superpower-<版本>.tgz
dsh --profile verify --port 3199 --no-open   # 启动日志里是带 token 的鉴权 URL

PROFILE_DIR="$DSH_HOME/profiles/verify"
DSH_VERIFY_ISOLATED=1 DSH_WEB_TOKEN=<token> python scripts/browser/verify-switch-ui.py \
  http://127.0.0.1:3199 .verify-shots "$PROFILE_DIR/cordis.patch.yml" .verify-shots/expected.json
DSH_VERIFY_ISOLATED=1 DSH_WEB_TOKEN=<token> python scripts/browser/verify-model-perception.py \
  http://127.0.0.1:3199 "$PROFILE_DIR" "$PROFILE_DIR/cordis.patch.yml" .verify-shots
```

`--from-default-profile` 每次都会用默认模板替换目标 profile：旧的 `package.json` 依赖、`node_modules` 和 `cordis.patch.yml` 都会被删除，禁止对真实 `~/.dsh` 或任何已有自定义 profile 使用。正确派生隔离 profile 的方式是在全新的一次性 `DSH_HOME` 下用 `dsh plugin --profile verify add @deepseek-ai/dsh-web-app` 新建（只带 `dsh-base`）再安装本地 tarball；验收完毕丢弃整个一次性目录。

浏览器脚本是手动可选验收（不在 `pnpm verify`/CI 内），所需 Python 包见 `scripts/browser/requirements.txt`（用 `python -m pip install -r scripts/browser/requirements.txt` 安装）；脚本要求显式 `DSH_VERIFY_ISOLATED=1` 并只打印本插件脱敏摘要。热装与热更新另需人工确认：跑着实例时 `dsh plugin --profile <实例名> add <新 tarball>`，免重启看面板页头「面板版本」是否变化。模型探针只覆盖无继承层的 `disabled` 开关 YAML 重放，不经过真实 settings/ConfigForm/Loader，也不覆盖语言切换与修复按钮；设置 `VERIFY_EXPECTED_PLUGIN_ROOT=<仓库根>` 可拒绝旧构建包。

### 发布流程（tag 触发全自动流水线）

发布交给 `.github/workflows/release.yml`：推送 `v*` 标签即自动完成 npm 发布与 GitHub Release 创建，本地不执行 `npm publish`。

```bash
# 1. 确认门禁全绿，且工作区干净
git status --short                 # 应无输出

# 2. 升版本号（patch 例：<x.y.z>）
#    编辑 package.json 的 version，字段值须与 tag 完全一致

# 3. 写 CHANGELOG
#    新增 "## [x.y.z] - YYYY-MM-DD" 段落。标题格式不能改，
#    release.yml 靠这个标题切出段落生成 GitHub Release 正文

# 4. 更新文档
#    常见问题里如果提到版本一律以 npm view 当前发布为准，CLAUDE.md 决策日志补一段

# 5. 提交并推送
git add -A
git commit -m "chore(release): v<x.y.z> — <本次变更摘要>"
git push origin main

# 6. 打标签并推送（触发 CI 发布）
git tag -a v<x.y.z> -m "v<x.y.z>"
git push origin v<x.y.z>

# 7. 观察流水线
#    https://github.com/Wenaixi/dsh-superpower/actions
```

### 流水线的硬性约束

- **版本一致性**：`release.yml` 会校验 tag 与 `package.json` 的 `version` 是否一致，
  不一致直接失败。步骤 2 与步骤 6 必须使用同一版本号。
- **幂等保护**：若该版本已存在于 npm，流水线会跳过 publish 并给出 warning。
  tag 重推或 workflow 重跑不会造成重复发布假红。
- **CHANGELOG 段落必需**：缺了对应 `## [版本]` 段落，Release 正文只会退化成一句提示，不报错。发版前自己确认段落在。
- **registry 固定**：发布固定走 `https://registry.npmjs.org`，不受 runner 镜像配置或本机 `registry` 影响。
- **前置依赖**：仓库 Settings → Secrets and variables → Actions 里要配好 `NPM_TOKEN`（Classic Publish Token），否则发布步骤会显式报错并给出配置指引。

### 发版后验证

```bash
# 官方源确认（国内镜像同步有延迟，以官方源为准）
npm view @wenaixi/dsh-superpower version --registry https://registry.npmjs.org

# 实机安装验证：确认 tarball 内文件与仓库一致、无平台残留
pnpm pack
tar -tzf wenaixi-dsh-superpower-<version>.tgz | head -30
```

---

## 同步上游

```bash
git clone --depth 1 https://github.com/obra/superpowers.git ../superpowers

# PowerShell（Windows）
$env:SP_UPSTREAM = (Resolve-Path ../superpowers/skills).Path
node scripts/review-sync.mjs

# bash / zsh
SP_UPSTREAM=../superpowers/skills node scripts/review-sync.mjs
```

不设 `SP_UPSTREAM` 时脚本会退到 `%TEMP%/sp-upstream/skills`，找不到就报错，不会静默跳过。

### 命名约定与同名裁决

15 个技能的 `frontmatter.name` 与目录名都用上游原名（`brainstorming`、`writing-plans`、`diagnosing-superpowers` 等），两边必须一致，否则 Provider 会打 name drift 警告。同步上游新增技能时直接用原名，不需要改写。

**同名优先语义：** 官方注册表在同一层内重名时按 `rank → 提供方顺序 → 本地顺序` 裁决，rank 越小越优先；跨层时最近层直接胜出，rank 只在同层内参与比较。本包 rank 是 10，比同层的 `dsh-skill-filesystem` 项目级和用户级（100–500）以及官方内置 bundled（600）都小。但本包作为 profile bundle 在全局层，preset 的 `skill-filesystem` 在 preset 层，默认 web/desktop 会话里 preset 层更近，会遮蔽本包的同名技能。

**每次同步上游新版本时：**

1. 拉上游 `skills/`，用 `SP_UPSTREAM` 指向它，再跑 `node scripts/review-sync.mjs`，看 deep 与 tokens 两段各自的差异报告。
2. 上游新增或改名的技能按原名同步进来，上游删掉的本地也删。
3. 正文保持上游英文原版，只做 DSH 专属化（去图形符号、改写非 DSH 平台引用、补 DSH 专属小节）；`using-superpowers/references/dsh-tools.md` 这类 DSH 专属文件保留。
4. 核对各技能 `frontmatter.name` 与目录名一致，文档里的技能名引用也用同一写法。
5. 跑 `pnpm build && pnpm typecheck && node scripts/verify.mjs`，再跑一次 `node scripts/review-sync.mjs` 确认无漂移，全绿再收工。
6. 同步完成后按本仓版本线发布，并在 `CHANGELOG.md` 记录所同步的上游版本。

---

有疑问请提 Issue，欢迎参与贡献。
