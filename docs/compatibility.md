# 宿主版本兼容性（Compatibility）

## 一、本插件依赖的宿主契约

| 契约 | 由谁提供 | 用途 |
| --- | --- | --- |
| `skills.registerProvider(factory)` | `@deepseek-ai/dsh-skill` | 注册 15 个 superpowers 技能的提供者 |
| `loader/volatile-update` 事件 | 宿主 | 本插件 skill 开关/语言 volatile 字段更新后失效自身缓存并通知宿主刷新 |
| `app-boot/config-reload` 事件 | 宿主 | 宿主配置/界面语言重载后失效自身缓存并清语言缓存 |
| `settings.configure({ auto: false }, fiber)` | 宿主 `settings`（可选） | 关闭自动生成的设置页，避免与本插件自带配置面板重复；`settings` 不存在时跳过 |
| `configForms.get(ns)` | `@deepseek-ai/dsh-client-ui-settings` | 读写本插件的设置页 |
| `configForms.whileServed(nss, cb)` | `@deepseek-ai/dsh-client-ui-settings` | **跨命名空间页面的正确挂载方式** |
| `slots.inject` / `slots.register` | `@deepseek-ai/dsh-client-ui-renderer` | 在 `plugins.bundle.config` 插槽注册设置卡 |

## 二、跨命名空间的面板必须用 `whileServed`（重要）

本插件的设置页会读 `locale` 命名空间的 preference（该命名空间**由别的插件拥有**）。

**错误写法**（会导致空渲染）：

```js
var localeForm = ctx.configForms.get('locale')
ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({ ... }, Panel))
```

在未组合 locale owner 的部署里，这会渲染出一个**永远空的语言选择器**——用户看到「有控件但没用」，且没有任何报错。

**正确写法（两个命名空间都到位才注册）**：

```js
ctx.effect(() =>
  ctx.configForms.whileServed([SETTINGS_NAMESPACE], () =>
    ctx.configForms.whileServed(['locale'], () => {
      var form = ctx.configForms.get(SETTINGS_NAMESPACE)
      var localeForm = ctx.configForms.get('locale')
      return ctx.slots.inject('plugins.bundle.config', () =>
        ctx.slots.register({ /* ... */ }, Panel),
      )
    }),
  ),
)
```

官方契约（`dsh-client-ui-settings` 的 `ConfigForm.whileServed` 注释）：跨命名空间的页面经此挂载，**owner 不在组合里时整页不出现痕迹**——这正是期望行为，而不是显示一个失效的控件。

**注意 `whileServed` 是「任一命名空间就绪」语义**：宿主实现用 `namespaces.some(...)` 判定，且 `register` 在 `off` 为 undefined 时只调用一次。把 `[SETTINGS_NAMESPACE, 'locale']` 放进同一个数组，只 serve 一个时回调就会执行，另一个 form 取到 undefined，渲染出不可用的空控件。因此必须像上面那样嵌套；也不要写成「回调里判断 served、未齐时返回空 disposer」：`off` 会保持非 undefined，第二个命名空间到达后再也不会调用 `register`。

同时注意：`whileServed` 的 disposer 需要调用方用 `ctx.effect` 包裹；它不会自行在调用方 context 上注册。

## 三、升级宿主后的核验清单

1. `pnpm verify && pnpm typecheck` —— 完整离线门禁：构建、全部脚本单测、`verify.mjs` 契约校验、技能开关与真实 Loader volatile 探针、同名裁决自研桩、会话目录更新探针，外加类型检查
2. 用隔离实例启动 web：一次性 `DSH_HOME` + 独立 profile，只装 `dsh-base`（新建 profile 自带）+ `dsh-web-app` + 本插件，确认无 `skipping profile bundle` / `disabling plugin`：

   ```bash
   # 一次性目录，绝不指向真实的 ~/.dsh；Windows 在 Git Bash 里同样适用
   export DSH_HOME=/tmp/dsh-verify-$(date +%s)
   dsh plugin --profile verify add @deepseek-ai/dsh-web-app
   dsh plugin --profile verify add @wenaixi/dsh-superpower
   dsh --profile verify --port 3199 --no-open
   ```
3. 打开插件设置卡，确认技能开关与语言选择器都能正常工作

## 四、兼容声明的判定规则

宿主只读两处：`engines.dsh`（有则独占判定、peer 全旁路），否则只校验 `@deepseek-ai/dsh*` 前缀的 peer。`cordis` / `schemastery` 不参与判定。

本插件声明 `engines.dsh: ">=0.3.0-0 <=0.3.99"`。下界用 `>=0.3.0-0` 放行 0.3.0 整条预发布线（alpha/rc）与正式版，但拒绝一切 0.3.0 以下版本：字面 `>=0.3.0` 在宿主 `includePrerelease: true` 判定下会拒掉 0.3.0 的预发布版本（如 `0.3.0-rc.2`、`0.3.0-rc.4`）（已实测），`-0` 正是为了绕开这一点。上界 `<=0.3.99` 把支持范围收在 0.3 线内，`0.3.100` 与 `0.4.0` 判定拒绝，宿主进入下一条线时不会被静默放行。

不要写成裸 `0.3.0-rc.1`（缺比较符会退化为精确匹配，连 `0.3.0-alpha.1` 都拒掉），也不要把下界写成 `<0.3.0-0` 式的旧开区间上界（预发布序比较里 `0.3.0-0` 小于 `0.3.0-alpha.1`，同样拒掉 alpha）。旧的宽松写法 `>=0.2.2-rc.1 <0.3.0` 会放行整条 0.3.0 预发布线却拒绝正式版，且仍接受 0.2.x，已弃用（本仓 8.1.9 起改为统一区间，理由见 CHANGELOG）。

## 五、双包名分发注意

本仓库同时发布 scoped（`@wenaixi/dsh-superpower`）与无 scope（`dsh-superpower`）两个包名，产物由构建脚本替换 `@@PACKAGE_NAME@@` 占位符生成。

**宿主按安装后的包名逐字校验**客户端模块 id、RPC 命名空间与插槽 key，所以产物必须跟着包名走——硬编码会让变体包加载失败。包名只从 `package.json` 读取，不设第二处真源。

## 六、已知限制与验收边界

- **语言自动模式的边界**：`language` 未设置时，Host 侧读取宿主保存的 `locale` 偏好；宿主未保存偏好时，模型目录与 `/` 唤出栏的技能描述一律按英文取词。浏览器/系统界面在缺省偏好下可能回退到中文，但插件当前未接收浏览器活动语言，真正跟随 active 需要后续把浏览器侧语言回传 Host。显式选择 `中文` 或 `English` 时行为不受此限制。
- **自动门禁是离线的**：`pnpm verify` 不启动真实浏览器或真实 DSH Web 实例；真实 DOM/React 渲染、真实 `app-boot/config-reload` 与 settings 派发仍需按上文在一次性隔离实例上人工验收。手动浏览器脚本不属于发布门禁，模型探针只重放无继承层的 `disabled` YAML 子集。
