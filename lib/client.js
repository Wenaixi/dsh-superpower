/**
 * @wenaixi/dsh-superpower — 浏览器半侧：技能开关面板
 *
 * 本文件是手写的 CJS factory 源，由 scripts/build-client.mjs 原样复制到 lib/client.js。
 * 不经 tsc 编译：DSH 客户端要求工厂形态的同步导出，tsc 无法产出；且一旦存在两个产物
 * 来源，两份产物必然漂移，且漂移时机取决于构建顺序。
 *
 * 面板落在插件管理页中本包卡片的详情页（plugins.bundle.config 插槽，key 为包名）。
 * 这是官方注册的插槽，无需自建页面或端口：宿主渲染该插槽时自带 ConfigForm 数据面。
 * 开关状态经官方 configForms 通道读写：ctx.configForms.get('superpowers') 返回的
 * ConfigForm 与本包 Config 的 volatile 字段一一对应，mutate 落盘到 profile 的
 * cordis.patch.yml，热生效且带乐观并发栅栏。
 *
 * 注意：bundle 详情页渲染本插槽时不传 owner 的 form 属性，只有 row/item 页才传。
 * 因此这里绝不读 props.form，一律走 inject 面自取的 ConfigForm。
 */

window.__ModuleLoader__.load({
  // 包名占位符，由 scripts/build-client.mjs 在构建期按 package.json 的 name 替换。
  // 宿主校验客户端模块 id 与安装后的包名逐字一致，硬编码会导致变体包加载失败。
  id: '@wenaixi/dsh-superpower',
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });

    var React = require('react');
    var h = React.createElement;
    var P = require('@deepseek-ai/dsh-client-ui-primitives');

    // 宿主条目 id，同时也是 settings 命名空间键；与 cordis.patch.yml 的 id 逐字相同。
    // 该命名空间是配置寻址路径，不随包名变化，否则已保存的用户配置会失联。
    var SETTINGS_NAMESPACE = 'superpowers';
    var PACKAGE_NAME = '@wenaixi/dsh-superpower';
    var NS = 'dsh-superpower';
    var DISABLED_FIELD = 'disabled';
    var LANGUAGE_FIELD = 'language';

    /**
     * 面板渲染所需的技能清单，按 skills/ 目录名升序。
     *
     * 浏览器读不到 skills/ 目录，只能内联；scripts/lib/client-manifest.mjs 在构建期
     * 逐项比对本清单与磁盘编目，任何漂移都会让构建失败。
     */
    const SKILL_CATALOG = [
      { name: 'brainstorming', description: 'Superpower Skill：创意工作前必用——创建功能、构建组件、新增能力或变更行为前，先澄清用户意图、需求与设计，再进入实现。', descriptionEn: 'Superpower Skill: You MUST use this before any creative work - creating features, building components, adding functionality, or modifying behavior. Explores user intent, requirements and design before implementation.' },
      { name: 'diagnosing-superpowers', description: 'Superpower Skill：当 superpowers 会话出错、human partner 想查原因（重复工作、忽略计划、技能未触发、耗时过长、成本过高、结果不佳）或想为维护者建缺陷报告时，适用当前或历史会话。', descriptionEn: 'Superpower Skill: Use when a superpowers session went wrong and your human partner wants to know why - repeated work, ignored plans, stumbles, poor results, a skill that didn\'t fire, it took too long, why is it so expensive, what is it doing - or wants to build a bug report for the superpowers maintainers, for the current session or a past one identified by id or path, on any harness.' },
      { name: 'dispatching-parallel-agents', description: 'Superpower Skill：面向 2 个以上无共享状态、无前后依赖的独立任务，并行委派多个 subagent 协同处理的高效分发模式。', descriptionEn: 'Superpower Skill: Use when facing 2+ independent tasks that can be worked on without shared state or sequential dependencies' },
      { name: 'executing-plans', description: 'Superpower Skill：当你在本会话中亲自作为实现者执行实施计划时使用——human partner 选择了内联执行，或环境不提供 subagent 工具。', descriptionEn: 'Superpower Skill: Use when executing an implementation plan in the current session as the implementer yourself — your human partner chose inline execution, or no subagent tool is available' },
      { name: 'finishing-a-development-branch', description: 'Superpower Skill：实现完成且全部测试通过后，用于决定分支集成方式，支持本地合并、创建 PR 或保留分支等完整收尾流程。', descriptionEn: 'Superpower Skill: Use when implementation is complete, all tests pass, and you need to decide how to integrate the work' },
      { name: 'receiving-code-review', description: 'Superpower Skill：收到代码评审意见时使用，实施建议前需技术验证与澄清，适用于反馈模糊或存疑场景，强调严谨核实而非盲从。', descriptionEn: 'Superpower Skill: Use when receiving code review feedback, before implementing suggestions, especially if feedback seems unclear or technically questionable - requires technical rigor and verification, not performative agreement or blind implementation' },
      { name: 'requesting-code-review', description: 'Superpower Skill：在任务完成、重大功能实现或准备合并到主分支时发起，用于校验实现是否符合需求与质量标准，建议定期执行。', descriptionEn: 'Superpower Skill: Use when completing tasks, implementing major features, or before merging to verify work meets requirements' },
      { name: 'subagent-driven-development', description: 'Superpower Skill：在当前会话内执行包含独立任务的实现计划时使用，基于 subagent 分发与逐任务评审保障质量。', descriptionEn: 'Superpower Skill: Use when executing implementation plans with independent tasks in the current session' },
      { name: 'systematic-debugging', description: 'Superpower Skill：遇到缺陷、测试失败或异常行为时使用，要求先完成根因分析再提出修复，确保系统化调试。', descriptionEn: 'Superpower Skill: Use when encountering any bug, test failure, or unexpected behavior, before proposing fixes' },
      { name: 'test-driven-development', description: 'Superpower Skill：实现新功能或修复缺陷时，编写实现代码前先写测试的测试驱动开发完整指南与流程约束规范。', descriptionEn: 'Superpower Skill: Use when implementing any feature or bugfix, before writing implementation code' },
      { name: 'using-git-worktrees', description: 'Superpower Skill：适用于需与当前 worktree 隔离的功能开发或执行实现计划前，通过原生工具优先、git worktree 兜底的方式确保独立 worktree 就绪。', descriptionEn: 'Superpower Skill: Use when starting feature work that needs isolation from current workspace or before executing implementation plans - ensures an isolated workspace exists via native tools or git worktree fallback' },
      { name: 'using-superpowers', description: 'Superpower Skill：适用于任何对话开始前，建立技能查找与调用规范，要求在任何回复前优先调用相关技能，包括澄清问题。', descriptionEn: 'Superpower Skill: Use when starting any conversation - establishes how to find and use skills, requiring skill invocation before ANY response including clarifying questions' },
      { name: 'verification-before-completion', description: 'Superpower Skill：在声称完成、修复或通过前强制执行校验，用于提交或创建 PR 前必须运行验证命令并确认输出，始终以证据为准而非断言。', descriptionEn: 'Superpower Skill: Use when about to claim work is complete, fixed, or passing, before committing or creating PRs - requires running verification commands and confirming output before making any success claims; evidence before assertions always' },
      { name: 'writing-plans', description: 'Superpower Skill：当已具备清晰的需求规格或多步骤 task description 且尚未开始编码时使用，用于把需求拆解为结构清晰、粒度可控、可直接执行、可测试与可验证的完整实施计划。', descriptionEn: 'Superpower Skill: Use when you have a spec or requirements for a multi-step task, before touching code' },
      { name: 'writing-skills', description: 'Superpower Skill：在创建新技能、编辑或重构现有技能，以及在部署前验证技能可用性、合规性与实际生效情况时使用。', descriptionEn: 'Superpower Skill: Use when creating new skills, editing existing skills, or verifying skills work before deployment' },
    ];

    var zh = {
      title: '技能开关',
      intro: '逐个控制本包 ' + SKILL_CATALOG.length + ' 个技能是否可用。关闭后模型看不到它，你也无法手动调用。立即生效，当前进行中的这一轮不受影响。',
      invocable: '启用',
      invocableHint: '关闭后该技能不再出现在模型可用技能目录中，skill 工具调用会被拒，也不再出现在斜杠命令补全与命令行技能清单里',
      search: '按名称或描述过滤技能',
      enableAll: '全部开启',
      enableAllHint: '把全部技能覆盖为启用：继承层默认禁用的技能也会被显式打开',
      disableAll: '全部关闭',
      resetAll: '恢复默认',
      resetHint: '清除本层的技能开关覆盖，回到继承层或默认值',
      disableAllHint: '关闭全部：模型不再看到这些技能，你也无法手动调用',
      empty: '没有匹配的技能',
      writeFailed: '保存失败',
      hostUnavailable: '当前宿主未提供本插件的配置通道，开关暂不可用',
      loading: '正在读取配置…',
      repair: '修复配置',
      repairHint: '检测到配置含损坏或非标准数据。修复会规范化有效项并清除无效项。',
      repairFailed: '修复失败，请重试',
      repairBusy: '有保存操作正在进行，请等待完成后再修复',
      repairBlocked: '继承层配置含损坏或非标准数据，本面板只能修复用户层，请在配置文件中手动清理。',

      langTitle: '技能介绍语言（用户「/」唤出菜单及模型可见）',
      langNote: '仅切换技能描述（用户输入「/」唤出与模型可见），技能正文保持英文原版。',
      langZh: '中文',
      langEn: 'English',
      langAuto: '跟随宿主（自动）',
      langUnsetHint: '未设置：跟随宿主界面语言；宿主未设置语言时默认使用英文（English）。仅切换技能描述（用户「/」唤出与模型可见），技能正文保持英文原版。',
      langDeployDefault: '部署默认：{lang}',
      langAutoLockedHint: '部署默认已设置技能语言，选「跟随宿主」会被宿主改写成该值并锁定；如需真正跟随宿主，请让部署方移除继承层的语言配置。',
    };

    var en = {
      title: 'Skill switches',
      intro: 'Control whether each of the ' + SKILL_CATALOG.length + ' skills in this bundle is available. Off means the model no longer sees it and you cannot invoke it by hand. Changes take effect immediately; the running turn is unaffected.',
      invocable: 'Enabled',
      invocableHint: 'Off removes the skill from the model catalog, rejects skill tool calls, and removes it from slash-command completion and the CLI skill list',
      search: 'Filter skills by name or description',
      enableAll: 'Enable all',
      enableAllHint: 'Override every skill to enabled, including skills the inherited layer disables by default',
      disableAll: 'Disable all',
      resetAll: 'Restore defaults',
      resetHint: 'Clear the skill-switch overrides in this layer; fall back to the inherited layer or defaults',
      disableAllHint: 'Turn everything off: the model no longer sees these skills and you cannot invoke them by hand',
      empty: 'No matching skill',
      writeFailed: 'Save failed',
      hostUnavailable: 'The Host does not expose this bundle configuration channel; switches are unavailable',
      loading: 'Loading configuration…',
      repair: 'Repair configuration',
      repairHint: 'The configuration contains corrupted or non-standard data. Repair normalizes valid entries and removes invalid ones.',
      repairFailed: 'Repair failed, please retry',
      repairBusy: 'A save is in progress; wait for it to finish before repairing',
      repairBlocked: 'The inherited configuration layer contains corrupted or non-standard data. This panel can only repair the user layer; clean it in the configuration file.',

      langTitle: 'Skill introduction language (visible in "/" slash menu & model)',
      langNote: 'Switches only skill descriptions (visible when typing "/" and to the model); skill bodies stay the English originals.',
      langZh: '中文',
      langEn: 'English',
      langAuto: 'Follow host (auto)',
      langUnsetHint: 'Not set: follows the Host UI language; English is the fallback when the Host sets no language. Switches only skill descriptions (visible when typing "/" and to the model); skill bodies stay English.',
      langDeployDefault: 'Deployment default: {lang}',
      langAutoLockedHint: 'The deployment default already sets the skill language, so "Follow host" would be rewritten by the Host to that value and pinned. To truly follow the host, ask the deployment to remove the inherited language setting.',
    };

    /* 官方样式注入契约：宿主唯一实现是 dsh-client-ui-renderer 的
       src/client/styles/document-styles.ts，它认的标记是 data-plugin(owner) +
       data-path(path) 这一对属性，并且只回收自己 records 内的节点，不扫描 DOM。
       历史上这里曾用过一套宿主并不存在的旧标记 API（形如 data-plugin- 加后缀那种写法），
       写错的后果是
       样式节点永不被回收，卸载后残留在文档里。真实标记的实现见 apply() 中样式注入的
       ctx.effect（data-plugin + data-path）。
       CSS_ID 用包名作前缀，避免与其它插件的模块化类名撞车。 */
    var CSS_ID = PACKAGE_NAME + '/SkillSwitchPanel.module.css';
    var CSS = [
      /* @wenaixi/dsh-superpower 技能开关面板：配色与字阶全部取自 DSH 语义别名，随主题自动切换 */
      '.spSw{display:flex;flex-direction:column;gap:12px;color:var(--dsw-alias-label-primary);font:var(--dsw-font-s-14)}',
      '.spSwTitle{margin:0;font:var(--dsw-font-s-strong-14);color:var(--dsw-alias-label-primary)}',
      '.spSwIntro{margin:0;font:var(--dsw-font-xs-13);color:var(--dsw-alias-label-secondary)}',

      /* 工具条：左按钮右搜索框 */
      '.spSwBar{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
      '.spSwSearch{flex:1 1 220px;min-width:0}',
      '.spSwSearch input[type=search]{border-radius:var(--dsw-radius-md)}',
      /* 技能列表：行分隔用相邻兄弟选择器，末行不会多出一条线 */
      '.spSwList{display:flex;flex-direction:column;margin:0;padding:0;list-style:none}',
      '.spSwItem{display:flex;align-items:flex-start;gap:24px;padding:12px 0;border-top:0.5px solid var(--dsw-alias-border-l2)}',
      '.spSwItem:first-child{border-top:0}',
      '.spSwMain{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}',
      '.spSwName{margin:0;font:var(--dsw-font-xs-strong-13);color:var(--dsw-alias-label-primary);word-break:break-word}',
      '.spSwDesc{margin:0;font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-tertiary)}',
      '.spSwErr{margin:4px 0 0;font:var(--dsw-font-xxxs-11);color:var(--dsw-alias-state-error-primary)}',
      /* 右侧单开关：标签在左、开关在右 */
      '.spSwSwitch{flex:none;display:flex;align-items:center;gap:10px}',
      /* 语言切换三段选择器：面板顶部全局，中文 / English / 跟随宿主（自动） */
      '.spSwLangBar{display:flex;flex-direction:column;gap:6px;margin-top:2px}',
      /* 只对未 hidden 的面板生效：无条件 display:flex 会压过 UA 的 [hidden]{display:none}，
         未选中的 tabpanel 仍参与布局并暴露给辅助技术。 */
      '.spSwLangPanel:not([hidden]){display:flex;flex-direction:column;gap:6px}',
      '.spSwLangTitle{margin:0;font:var(--dsw-font-xs-strong-13);color:var(--dsw-alias-label-primary)}',
      '.spSwLangNote{margin:0;font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-tertiary);line-height:1.5}',
      '.spSwLangFailure{margin:0;font:var(--dsw-font-xxs-12);color:var(--dsw-alias-state-error-primary)}',
      /* 损坏配置提示与显式修复按钮 */
      '.spSwRepair{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
      '.spSwSwitchLabel{white-space:nowrap;font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-secondary)}',
      '.spSwEmpty{margin:0;padding:24px 0;font:var(--dsw-font-xs-13);color:var(--dsw-alias-label-tertiary);text-align:center}',
      /* 窄屏：开关区落到文字下方 */
      '@media (max-width:600px){.spSwItem{flex-direction:column;gap:8px}}',
      '@media (prefers-reduced-motion:reduce){.spSw *{transition:none!important}}',
    ].join('\n');

    /**
     * 已知标准技能名白名单集合。
     * 必须是 Set：普通对象会把原型链上的键（'toString'、'constructor' 等）当真值，
     * 脏数据里的这些键会被当成合法技能名保留，甚至被自愈写成 set；
     * Host 侧 KNOWN_SKILLS 也是 Set，两端判定必须同构。
     */
    var KNOWN_SKILLS = new Set(SKILL_CATALOG.map(function (skill) { return skill.name; }));

    /**
     * 读取禁言字典里某个技能是否被关闭。缺项与 falsy 一律视为开启。
     */
    function isBlocked(dictionary, name) {
      return !!dictionary && dictionary[name] === true;
    }

    /**
     * 非标真值列表：清洗与修复必须共用同一判定，否则「提取」认下的值
     * 会在「修复」时按另一套规则处理。
     */
    function isTruthySwitchValue(val) {
      return val === true ||
        val === 'true' ||
        val === 1 ||
        val === '1' ||
        val === 'yes' ||
        val === 'on' ||
        val === 'disabled';
    }

    /**
     * 非标假值列表：清洗会丢弃它们（既不是禁用，也不是显式启用覆盖），
     * 但修复时不能一律 unset：继承层禁用时 unset 会被宿主改写成 set 继承值。
     */
    function isFalsySwitchValue(val) {
      return val === 'false' || val === 'no' || val === 'off' || val === '0' || val === 0;
    }

    /**
     * 容灾清洗并提取禁言字典。
     * 1. 过滤非合法技能名与原型污染键；
     * 2. 宽容识别非标真值（true, "true", 1, "1", "yes", "on", "disabled"）；
     * 3. 显式 false 保留为「启用覆盖」；其余假值（"false", 0, "no", "off" 等）忽略。
     */
    function extractCleanDisabled(value) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return Object.create(null);
      }
      var clean = Object.create(null);
      Object.keys(value).forEach(function (key) {
        if (key === '__proto__' || key === 'constructor' || key === 'prototype') return;
        if (!KNOWN_SKILLS.has(key)) return;
        var val = value[key];
        if (isTruthySwitchValue(val)) {
          clean[key] = true;
        } else if (val === false) {
          /* 显式 false 是「启用覆盖」而不是脏值：宿主对 unset 会把继承层的禁用值
             改写成 set 继承值，用户层必须能保留 false 才压得住下层补丁的禁用默认值。 */
          clean[key] = false;
        }
      });
      return clean;
    }

    /**
     * 读取当前语言偏好（三态，含容灾自愈提取）：
     * 支持从非标语言码（如 'zh-CN', 'zh_CN', 'en-US', 'chinese' 等）自愈归一化；
     * 缺项或未知输入返回 undefined（跟随宿主）。
     */
    function readLanguage(value) {
      var raw = value && value[LANGUAGE_FIELD];
      if (typeof raw !== 'string') return undefined;
      var lower = raw.trim().toLowerCase().replace(/_/g, '-');
      if (lower === 'zh' || lower.indexOf('zh-') === 0 || lower === 'chinese') return 'zh';
      if (lower === 'en' || lower.indexOf('en-') === 0 || lower === 'english') return 'en';
      return undefined;
    }

    /**
     * 把宿主 locale preference 归一为插件支持的两种描述语言。
     *
     * 与 Host 侧 hostLanguageFrom 的主语言前缀规则同源：zh 前缀 -> 'zh'，
     * 其余已设置语言 -> 'en'（宿主未匹配时自身也回退英文）。
     * 未设置（非字符串，含 undefined/null）时与宿主 FALLBACK_LOCALE(en) 一致，
     * 不再折叠成中文：英/日/德界面下 preference 缺省时不应显示中文。
     */
    function normalizeHostLanguage(preference) {
      if (typeof preference !== 'string') return 'en';
      var primary = preference.trim().toLowerCase().replace(/_/g, '-').split('-')[0];
      return primary === 'zh' ? 'zh' : 'en';
    }

    /**
     * 纯函数探测配置是否包含损坏数据、非标格式或需要自愈修复的结构。
     */
    function isConfigCorrupted(value) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return true;
      var rawDisabled = value[DISABLED_FIELD];
      if (rawDisabled !== undefined && rawDisabled !== null) {
        if (typeof rawDisabled !== 'object' || Array.isArray(rawDisabled)) return true;
        var keys = Object.keys(rawDisabled);
        for (var i = 0; i < keys.length; i++) {
          var k = keys[i];
          if (!KNOWN_SKILLS.has(k)) return true;
          if (rawDisabled[k] !== true && rawDisabled[k] !== false) return true; // 只接受标准布尔值
        }
      }
      var rawLang = value[LANGUAGE_FIELD];
      if (rawLang !== undefined && rawLang !== null && rawLang !== 'zh' && rawLang !== 'en') {
        return true;
      }
      return false;
    }

    /**
     * 判定单个配置层（用户层 / 继承层）是否损坏。
     * 层缺失代表「没有这层覆盖」，是正常状态而不是损坏；只有存在且内容非标时才算脏。
     */
    function isLayerCorrupted(layer) {
      if (layer === undefined || layer === null) return false;
      return isConfigCorrupted(layer);
    }

    /**
     * 客户端配置控制器深度模块 (Deep Module)：
     * 将 DSH ConfigForm 订阅、批处理 ops 拍平、旧表原子继承、disposed 拦截与堆栈归集彻底封闭在门后。
     */
    class SwitchPanelModel {
      constructor(scope, options) {
        this.scope = scope;
        this.t = (options && options.t) || ((k) => k);
        this.allNames = (options && options.allNames) || [];
        this.skills = (options && options.skills) || SKILL_CATALOG;
        this.keyword = '';
        this.listeners = new Set();
        this.pending = {};
        this._pendingCounts = Object.create(null);
        this.failures = {};
        this._repairing = false;
        this._repairBusyShown = false;
        this.unsubscribe = null;
        this._cachedSnapshot = null;
        this._bindScope(scope);
      }

      _bindScope(scope) {
        if (this.scope !== scope) {
          if (this.unsubscribe) {
            this.unsubscribe();
            this.unsubscribe = null;
          }
          this.scope = scope;
          this._cachedSnapshot = null;
        }
        if (this.scope && typeof this.scope.subscribe === 'function' && !this.unsubscribe) {
          this.unsubscribe = this.scope.subscribe(() => {
            this._cachedSnapshot = null;
            this._notify();
          });
        }
      }

      updateScope(nextScope) {
        /* 只在「真的换了 scope」或「可订阅 scope 丢了订阅」时广播。
           dispose() 会退订，StrictMode 的 mount -> cleanup -> mount 需要补订阅，
           否则 _bindScope 不会再订阅，getSnapshot 永远命中旧缓存，面板冻结且无报错。
           不可订阅的 scope（ConfigPageForm 形状：只有 state/mutate）没有外部变更源，
           同一对象反复 updateScope 必须零通知：否则渲染期同步 _notify 会经
           useSyncExternalStore 的 listener 形成「渲染 -> 通知 -> 重渲染」自更新循环。 */
        var changed = this.scope !== nextScope;
        var resubscribe = !this.unsubscribe && nextScope && typeof nextScope.subscribe === 'function';
        if (!changed && !resubscribe) return;
        this._bindScope(nextScope);
        this.disposed = false; // 复用实例重新生效
        this._cachedSnapshot = null;
        this._notify();
      }

      subscribe(listener) {
        this.listeners.add(listener);
        /* StrictMode 重挂载时 useSyncExternalStore 会在不重渲染的情况下重新订阅：
           dispose() 已置 disposed 并退订，这里必须同时复活实例，否则 _submit 与
           repairConfig 会一直拒绝写入（面板能看不能写）。dispose() 已清空
           _cachedSnapshot，无需额外失效。 */
        if (this.disposed) this.disposed = false;
        /* 同时补上对 scope 的订阅，不再依赖每轮渲染的 updateScope 触发。 */
        if (!this.unsubscribe && this.scope && typeof this.scope.subscribe === 'function') {
          this._bindScope(this.scope);
        }
        return () => this.listeners.delete(listener);
      }

      /**
       * 同步最新的翻译器。
       * locale revision 变化后宿主会用新的 t 重新渲染；模型若继续缓存构造时的旧 t，
       * 之后的失败文案会停留在旧语言。只在渲染路径同步，不进快照，无需广播。
       */
      setTranslator(nextT) {
        if (typeof nextT === 'function') this.t = nextT;
      }

      _notify() {
        this.listeners.forEach((fn) => {
          try { fn(); } catch (e) {}
        });
      }

      getSnapshot() {
        /* 缓存不再以 scope 是否可订阅为前提：props.form（ConfigPageForm 形状）
           没有 subscribe 时，旧守卫会让每次调用都新建快照，违反
           useSyncExternalStore 的引用稳定性契约。缓存失效全部由内部变更点
           （_bindScope / updateScope / setKeyword / pending / failures / dispose）
           显式清空；scope 不可订阅时本来也不存在外部变更通知。 */
        if (this._cachedSnapshot) {
          return this._cachedSnapshot;
        }

        var snap = (this.scope && typeof this.scope.getSnapshot === 'function')
          ? this.scope.getSnapshot()
          : { status: 'loading', writable: false, value: {} };

        var value = snap.value || {};
        var disabled = extractCleanDisabled(value[DISABLED_FIELD]);
        /* 合并值（默认值 → 继承层 → 用户层）决定实际生效的语言，技能描述按它取词。 */
        var language = readLanguage(value);
        /* 覆盖判定必须只看用户层：ConfigFormSnapshot 契约规定 user 层字段「存在」才算
           覆盖，用合并值推导会把继承层的语言误报成本层配置。老形状快照没有分层时
           退回合并值，保持原有行为。
           键存在即覆盖，null 也算：宿主 mergeLayers 里 null 会整体替换继承值，
           此时生效语言是「跟随宿主」，不是继承层那个值。 */
        var hasLayers = 'user' in snap || 'base' in snap;
        var userHasLanguage = hasLayers && Object.hasOwn(snap.user ?? {}, LANGUAGE_FIELD);
        var userLangRaw = hasLayers && snap.user && typeof snap.user === 'object' ? snap.user[LANGUAGE_FIELD] : undefined;
        /* 用户层只有有效语言值或显式 null 才算「已配置」；非标脏码（如 'fr'/'auto'）按无效处理，
           与实际生效的「跟随宿主」一致，并保留 corrupted/修复入口。 */
        var langConfigured = hasLayers
          ? (userHasLanguage && (readLanguage(snap.user) !== undefined || userLangRaw === null))
          : language !== undefined;
        var langValue = hasLayers
          ? (readLanguage(snap.user) || 'auto')
          : (language !== undefined ? language : 'auto');
        /* 继承层语言单独暴露为「部署默认」：只有用户层没有该键时它才是实际生效值。
           宿主 mutate 会把「unset 且继承层有值」的路径改写成 set 继承值，所以继承层
           有语言时「跟随宿主」无法真正表达，只能禁用并说明，避免选自动反而写死。 */
        var langBase = hasLayers && !userHasLanguage ? readLanguage(snap.base) : undefined;
        var langAutoLocked = hasLayers && !userHasLanguage && readLanguage(snap.base) !== undefined;
        /* 修复只能写用户层（ConfigForm.mutate 只改用户覆盖），所以「可修复的损坏」
           必须以 snap.user 判定；继承层（snap.base）的脏值改不动，单独标记为不可修复。
           老形状快照（测试桩或旧宿主）没有这两个字段时，回退到合并值判定。 */
        var corrupted = hasLayers ? isLayerCorrupted(snap.user) : isConfigCorrupted(value);
        var unfixable = hasLayers ? isLayerCorrupted(snap.base) : false;

        this._cachedSnapshot = {
          status: snap.status || 'ready',
          writable: snap.writable !== false,
          disabled: disabled,
          language: language,
          langConfigured: langConfigured,
          langValue: langValue,
          langBase: langBase,
          langAutoLocked: langAutoLocked,
          keyword: this.keyword,
          corrupted: corrupted,
          unfixable: unfixable,
          pending: this.pending,
          failures: this.failures,
          repairing: this._repairing === true,
        };
        return this._cachedSnapshot;
      }

      buildRepairOps() {
        var snap = this.getSnapshot();
        var ops = [];
        var scopeSnap = (this.scope && typeof this.scope.getSnapshot === 'function')
          ? this.scope.getSnapshot()
          : {};
        /* 修复只能写用户层：读 snap.user 而不是合并后的 value，
           否则继承层的禁用项会被 unset 成「把继承值抄进用户层」。
           老形状快照没有 user 字段时回退到 value，保持原有可修复能力。 */
        var rawValue = (scopeSnap && 'user' in scopeSnap ? scopeSnap.user : scopeSnap && scopeSnap.value) || {};
        /* 继承层的禁用值决定 unset 的后果：宿主对 unset 会把继承值改写成 set 继承值
           （settings 的 mutate）。先按与提取器同源的规则清洗，非标真值也算禁用。 */
        var baseDisabled = extractCleanDisabled(
          scopeSnap && scopeSnap.base && scopeSnap.base[DISABLED_FIELD],
        );
        var rawDisabled = rawValue[DISABLED_FIELD];
        if (rawDisabled && typeof rawDisabled === 'object' && !Array.isArray(rawDisabled)) {
          Object.keys(rawDisabled).forEach(function (k) {
            if (!KNOWN_SKILLS.has(k)) {
              ops.push({ op: 'unset', path: [DISABLED_FIELD, k] });
              return;
            }
            /* 按用户层原始值表达意图，而不是按合并后的干净值：extractCleanDisabled
               会丢弃 'false'/'no'/'off'/0 这类非标假值，合并值里它们什么都不剩，
               看起来像「无需处理」；但 unset 在继承层有禁用值时会被宿主改写成
               set 继承值 true，把用户看到为开启的技能静默关掉。 */
            var val = rawDisabled[k];
            if (isTruthySwitchValue(val)) {
              ops.push({ op: 'set', path: [DISABLED_FIELD, k], value: true });
            } else if (val === false) {
              /* 显式 false 是压住继承层禁用值的启用覆盖，必须原样保留。 */
              ops.push({ op: 'set', path: [DISABLED_FIELD, k], value: false });
            } else if (isFalsySwitchValue(val)) {
              /* 非标假值：继承层禁用时 unset 会弹回禁用，改发 set false 保持开启；
                 继承层没有禁用值时 unset，让配置回到干净状态。 */
              if (isBlocked(baseDisabled, k)) {
                ops.push({ op: 'set', path: [DISABLED_FIELD, k], value: false });
              } else {
                ops.push({ op: 'unset', path: [DISABLED_FIELD, k] });
              }
            } else {
              ops.push({ op: 'unset', path: [DISABLED_FIELD, k] });
            }
          });
        } else if (rawDisabled !== undefined && rawDisabled !== null) {
          /* disabled 整个字段坏掉时（字符串、数组、数字等），上面的分支进不去，
             而 snap.disabled 对非对象返回空字典、也生成不出 set。结果 ops 恒为空，
             repairConfig 直接返回 false，配置永远停在损坏态。
             这里显式 unset 整个字段，让 schema 默认值 {} 接管。 */
          ops.push({ op: 'unset', path: [DISABLED_FIELD] });
        }
        var rawLang = rawValue[LANGUAGE_FIELD];
        if (rawLang !== undefined && rawLang !== null) {
          if (snap.language !== undefined) {
            ops.push({ op: 'set', path: [LANGUAGE_FIELD], value: snap.language });
          } else {
            ops.push({ op: 'unset', path: [LANGUAGE_FIELD] });
          }
        }
        return ops;
      }

      async repairConfig(force) {
        var snap = this.getSnapshot();
        if ((!force && !snap.corrupted) || !snap.writable || !this.scope || this.disposed) {
          return false;
        }
        if (this._repairing) {
          this._showRepairBusy();
          return false;
        }
        /* 修复批按点击瞬间的旧快照生成，却会排在在飞写入之后执行：
           它可能把用户刚提交的开关操作重新撤销，磁盘配置与最后一次操作不一致。
            修复与普通写入共用同一条串行路径：等当前保存完成再修复。 */
        if (Object.keys(this._pendingCounts).length > 0) {
          this._showRepairBusy();
          return false;
        }
        this._repairing = true;
        this._clearFailures(['repair']);
        /* repairing 进入快照并广播，UI 才能及时禁用全部控件。 */
        this._cachedSnapshot = null;
        this._notify();
        try {
          var ops = this.buildRepairOps();
          if (ops.length === 0) {
            /* 用户层整体不是对象时（如 'oops'、[]），buildRepairOps 从它身上读不到
               disabled/language，生成不出任何 op；但损坏仍在。无条件返回 true 会让
               损坏提示永久停留、每次点击都「成功」却零写入，用户没有任何反馈。 */
            if (snap.corrupted) {
              this._setFailures(['repair'], this.t('repairFailed'));
              return false;
            }
            return true;
          }
          var accepted = await this.scope.mutate(ops);
          if (accepted === false) {
            /* 与 _submit 对齐：mutate 拒绝（revision 冲突、只读竞态等）必须让用户看见，
               否则点「修复配置」毫无反应。 */
            this._setFailures(['repair'], this.t('repairFailed'));
            return false;
          }
          this._clearFailures(['repair']);
          return true;
        } catch (e) {
          console.error('[dsh-superpower] repairConfig failed:', e);
          this._setFailures(['repair'], this.t('repairFailed'));
          return false;
        } finally {
          this._repairing = false;
          this._cachedSnapshot = null;
          this._notify();
        }
      }

      _showRepairBusy() {
        this._repairBusyShown = true;
        this._setFailures(['repair'], this.t('repairBusy'));
      }

      setKeyword(query) {
        var next = String(query || '');
        if (this.keyword !== next) {
          this.keyword = next;
          this._cachedSnapshot = null;
          this._notify();
        }
      }

      getVisibleSkills(hostActive) {
        var snap = this.getSnapshot();
        var language = snap.language;
        var effective = language === undefined ? (hostActive === 'en' ? 'en' : 'zh') : language;
        var lower = this.keyword.trim().toLowerCase();
        var list = this.skills;
        var skillText = function (skill) {
          return effective === 'en' && skill.descriptionEn ? skill.descriptionEn : skill.description;
        };
        var matches = lower === ''
          ? list
          : list.filter(function (skill) {
              var name = skill.name.toLowerCase();
              return name.indexOf(lower) >= 0
                || skill.description.toLowerCase().indexOf(lower) >= 0
                || (skill.descriptionEn || '').toLowerCase().indexOf(lower) >= 0;
            });
        return matches.map(function (skill) {
          return Object.assign({}, skill, { displayText: skillText(skill) });
        });
      }

      _buildOps(names, op) {
        var list = Array.isArray(names) ? names : [names];
        /* 启用操作必须能覆盖继承层的禁用默认值：宿主对 unset 会在 base 同路径有值时
           改发 set 继承值（settings 的 mutate），只发 unset 时开关会静默弹回。
           base 里该技能为禁用时改发 set false（显式启用覆盖），否则仍用 unset
           保持用户层干净。 */
        var scopeSnap = (this.scope && typeof this.scope.getSnapshot === 'function')
          ? this.scope.getSnapshot()
          : {};
        var baseDisabled = extractCleanDisabled(scopeSnap && scopeSnap.base && scopeSnap.base[DISABLED_FIELD]);
        var ops = [];
        list.forEach(function (name) {
          if (op === 'disable') {
            ops.push({ op: 'set', path: [DISABLED_FIELD, name], value: true });
          } else if (op === 'reset') {
            /* 恢复默认是「重置禁言表」：无论继承层是否禁用都只发 unset，让继承层与
               schema 默认值重新接管。绝不能改发 set false，那会把部署配置里的
               「默认禁用」变成用户层的「显式启用」。 */
            ops.push({ op: 'unset', path: [DISABLED_FIELD, name] });
          } else if (baseDisabled[name] === true) {
            ops.push({ op: 'set', path: [DISABLED_FIELD, name], value: false });
          } else {
            ops.push({ op: 'unset', path: [DISABLED_FIELD, name] });
          }
        });
        return ops;
      }

      async _submit(names, ops) {
        if (!this.scope || this.disposed || typeof this.scope.mutate !== 'function') {
          var err = new Error(this.t('hostUnavailable'));
          console.error('[dsh-superpower] form.mutate failed:', err);
          this._setFailures(names, this.t('writeFailed') + ': ' + err.message);
          return false;
        }
        if (this._repairing) {
          /* 修复在飞期间普通写入不排队：基于旧快照的修复批与并发写入会互相覆盖。 */
          var busyErr = new Error(this.t('repairBusy'));
          console.error('[dsh-superpower] form.mutate rejected during repair:', busyErr);
          this._setFailures(names, this.t('writeFailed') + ': ' + busyErr.message);
          return false;
        }

        this._setPending(names, true);
        this._clearFailures(names);

        try {
          var accepted = await this.scope.mutate(ops);
          if (accepted === false) {
            throw new Error(this.t('writeFailed'));
          }
          this._clearFailures(names);
          return true;
        } catch (error) {
          console.error('[dsh-superpower] form.mutate failed:', error);
          var msg = this.t('writeFailed') + ': ' + String(error && error.message ? error.message : error);
          this._setFailures(names, msg);
          return false;
        } finally {
          this._setPending(names, false);
        }
      }

      _setPending(names, isPending) {
        var next = Object.assign({}, this.pending);
        var counts = this._pendingCounts;
        var self = this;
        names.forEach(function (name) {
          if (isPending) {
            counts[name] = (counts[name] || 0) + 1;
            next[name] = true;
          } else {
            var left = (counts[name] || 0) - 1;
            if (left > 0) {
              counts[name] = left;
            } else {
              delete counts[name];
              delete next[name];
            }
          }
        });
        this.pending = next;
        this._cachedSnapshot = null;
        this._notify();
        /* 所有写入都结束且不在修复中：清掉只属于瞬态的 repairBusy 提示，保留真正的 repairFailed。 */
        if (!isPending && Object.keys(counts).length === 0 && !this._repairing && this._repairBusyShown) {
          this._repairBusyShown = false;
          this._clearFailures(['repair']);
        }
      }

      _setFailures(names, message) {
        var next = Object.assign({}, this.failures);
        names.forEach(function (name) { next[name] = message; });
        if (names.indexOf('repair') >= 0) this._repairBusyShown = message === this.t('repairBusy');
        this.failures = next;
        this._cachedSnapshot = null;
        this._notify();
      }

      _clearFailures(names) {
        var next = Object.assign({}, this.failures);
        var changed = false;
        if (names.indexOf('repair') >= 0) this._repairBusyShown = false;
        names.forEach(function (name) {
          if (next[name]) {
            delete next[name];
            changed = true;
          }
        });
        if (changed) {
          this.failures = next;
          this._cachedSnapshot = null;
          this._notify();
        }
      }

      toggle(name, nextState) {
        var op = nextState ? 'enable' : 'disable';
        var ops = this._buildOps([name], op);
        return this._submit([name], ops);
      }

      setLanguage(next) {
        var ops = next === 'auto'
          ? [{ op: 'unset', path: [LANGUAGE_FIELD] }]
          : [{ op: 'set', path: [LANGUAGE_FIELD], value: next }];
        return this._submit(['language'], ops);
      }

      enableAll() {
        var ops = this._buildOps(this.allNames, 'enable');
        return this._submit(this.allNames, ops);
      }

      disableAll() {
        var ops = this._buildOps(this.allNames, 'disable');
        return this._submit(this.allNames, ops);
      }

      resetAll() {
        // Q2 裁决：恢复默认纯粹重置技能禁言表，保持语言偏好正交独立
        var ops = this._buildOps(this.allNames, 'reset');
        return this._submit(this.allNames, ops);
      }

      dispose() {
        if (this.unsubscribe) {
          this.unsubscribe();
          this.unsubscribe = null;
        }
        this.listeners.clear();
        // 快照缓存必须一并清掉：残留旧快照会让复用实例永远命中过期数据
        this._cachedSnapshot = null;
        this.disposed = true;
      }
    }

    /**
     * 技能开关面板 (View)。纯渲染视图，完全由 SwitchPanelModel 控制器驱动。
     *
     * props.actions.form 是本面板绑定的 ConfigForm 控制器。
     */
    function SkillSwitchPanel(props) {
      var t = props.t;
      var form = props && props.actions && props.actions.form;
      /* useLocaleActive 的选择器收到的是 ConfigFormSnapshot（{status, value,
         revision, writable, ...}），不是裸配置值。以前直接读 v.preference，
         该字段恒为 undefined，于是宿主切英文时面板仍按中文回退。必须下钻到
         v.value 再取字段。 */
      var hostActive = props.useLocaleActive(function (v) {
        var raw = v && typeof v === 'object' && v.value && typeof v.value === 'object' ? v.value : v;
        return normalizeHostLanguage(raw && raw.preference);
      });
      var allNames = SKILL_CATALOG.map(function (skill) { return skill.name; });

      var modelRef = React.useRef(null);
      if (!modelRef.current) {
        modelRef.current = new SwitchPanelModel(form, { t: t, allNames: allNames });
      } else {
        modelRef.current.updateScope(form);
      }

      React.useEffect(() => {
        /* 挂载只注册回收，绝不写盘：严格模式会双挂载，自动 repairConfig 会
           消耗 revision 并写 profile 补丁，与本仓「挂载零副作用」纪律冲突。
           损坏配置改由用户在面板上显式点击「修复配置」按钮触发。 */
        return () => {
          if (modelRef.current) modelRef.current.dispose();
        };
      }, []);

      var state = React.useSyncExternalStore(
        (listener) => modelRef.current.subscribe(listener),
        () => modelRef.current.getSnapshot()
      );
      var controller = modelRef.current;
      /* locale revision 变化后宿主用新的 t 重渲染，必须同步给模型，
         否则之后的失败文案仍是旧语言。 */
      controller.setTranslator(t);

      /* ConfigFormSnapshot.status 是三态：loading 表示宿主尚未下发首个
         section，不是能力缺失，不能渲染成「未提供配置通道」的硬失败。 */
      if (state.status === 'loading') {
        return h('div', { className: 'spSw' },
          h('h4', { className: 'spSwTitle' }, t('title')),
          h('p', { className: 'spSwIntro' }, t('loading')));
      }

      if (state.status !== 'ready') {
        return h('div', { className: 'spSw' },
          h('h4', { className: 'spSwTitle' }, t('title')),
          h('p', { className: 'spSwIntro' }, t('hostUnavailable')));
      }

      var disabled = state.disabled;
      var language = state.language;
      var langConfigured = state.langConfigured;
      var langValue = state.langValue;
      var langAutoLocked = state.langAutoLocked;
      var langOptions = [
        { value: 'zh', label: t('langZh') },
        { value: 'en', label: t('langEn') },
        {
          value: 'auto',
          label: t('langAuto'),
          /* 继承层有语言时宿主会把 unset 改写成 set 继承值：选「自动」等于写死。
             锁定原因用 title 与选中面板的提示说明；段本身不禁用，否则选中态下
             整个 tablist 唯一 tabIndex=0 的 tab 不可聚焦，键盘完全进不来。
             真正的拦截在 onChange 的守卫里。 */
          title: langAutoLocked ? t('langAutoLockedHint') : undefined,
        },
      ];
      var writable = state.writable;
      var repairing = state.repairing === true;
      var anyPending = Object.keys(state.pending).length > 0;

      var shown = controller.getVisibleSkills(hostActive);

      var rows = shown.map(function (skill) {
        var busy = !!state.pending[skill.name] || repairing || !writable;
        var failure = state.failures[skill.name];
        var on = !isBlocked(disabled, skill.name);
        return h('li', { key: skill.name, className: 'spSwItem' },
          h('div', { className: 'spSwMain' },
            h('div', { className: 'spSwName' }, skill.name),
            h('p', { className: 'spSwDesc' }, skill.displayText),
            failure ? h('p', { className: 'spSwErr', role: 'alert' }, failure) : null),
          h('div', { className: 'spSwSwitch' },
            h('span', { className: 'spSwSwitchLabel' }, t('invocable')),
            h(P.Switch, {
              checked: on,
              disabled: busy,
              label: t('invocable') + ' ' + skill.name,
              title: t('invocableHint'),
              onChange: function (next) {
                controller.toggle(skill.name, next);
              },
            })));
      });

      return h('div', { className: 'spSw' },
        h('h4', { className: 'spSwTitle' }, t('title')),
        h('p', { className: 'spSwIntro' }, t('intro')),
        state.corrupted && writable
          ? h('div', { className: 'spSwRepair' },
              h('p', { className: 'spSwLangNote' }, t('repairHint')),
              h(P.Button, {
                variant: 'outline',
                size: 'sm',
                disabled: repairing || !writable,
                title: repairing ? t('repairBusy') : t('repairHint'),
                onClick: function () { return controller.repairConfig(true); },
              }, t('repair')))
          : null,
        state.unfixable
          ? h('p', { className: 'spSwLangNote' }, t('repairBlocked'))
          : null,
        state.failures['repair']
          ? h('p', { className: 'spSwErr', role: 'alert' }, state.failures['repair'])
          : null,
        h('div', { className: 'spSwLangBar' },
          h('div', { className: 'spSwLangTitle' }, t('langTitle')),
          h(P.SegmentedControl, {
            id: 'spSwLang',
            label: t('langTitle'),
            value: langValue,
            options: langOptions,
            disabled: !writable || repairing || !!state.pending['language'],
            /* 自动段在继承层有语言时仍可聚焦（键盘可达），但点击必须被拦下：
               宿主会把它改写成显式锁定值，写入等于假装跟随。 */
            onChange: function (next) {
              if (next === 'auto' && langAutoLocked) return;
              controller.setLanguage(next);
            },
          }),
          /* 继承层语言不是本层配置，但它是实际生效值：单独标注为「部署默认」，
             让用户明白为什么「跟随宿主」不可选。 */
          state.langBase !== undefined
            ? h('p', { className: 'spSwLangNote', 'data-note': 'deploy-default' }, t('langDeployDefault', {
                lang: t(state.langBase === 'en' ? 'langEn' : 'langZh'),
              }))
            : null,
          /* SegmentedControl 的每个 tab 是 <id>-<value>，aria-controls 指向
             <id>-<value>-panel；面板必须由使用方渲染，否则 aria-controls 悬空
             （读屏器会把 tab 读成控制一个不存在的区域）。三个 tab 各渲染一个
             tabpanel，未选中的加 hidden：任意 tab 的 IDREF 都能解析到元素。
             内容只挂在当前选中的面板上，避免同一段文案在无障碍树里重复三份。 */
          ...langOptions.map(function (option) {
            var selected = option.value === langValue;
            return h('div', {
              key: option.value,
              id: 'spSwLang-' + option.value + '-panel',
              role: 'tabpanel',
              'aria-labelledby': 'spSwLang-' + option.value,
              hidden: !selected,
              className: 'spSwLangPanel',
            },
              selected
                ? (option.value === 'auto' && langAutoLocked
                  ? h('p', { className: 'spSwLangNote' }, t('langAutoLockedHint'))
                  : (!langConfigured
                    ? h('p', { className: 'spSwLangNote' }, t('langUnsetHint'))
                    : h('p', { className: 'spSwLangNote' }, t('langNote'))))
                : null,
              selected && state.failures['language']
                ? h('span', { className: 'spSwLangFailure', role: 'alert' }, state.failures['language'])
                : null);
          })),

        h('div', { className: 'spSwBar' },
          h(P.Button, {
            variant: 'outline',
            size: 'sm',
            /* 任一写入或修复在飞时禁用批量按钮；pending 已按名计数，不再被早结束的一批提前清空。 */
            disabled: !writable || repairing || anyPending,
            title: t('enableAllHint'),
            onClick: function () { controller.enableAll(); },
          }, t('enableAll')),
          h(P.Button, {
            variant: 'outline',
            size: 'sm',
            disabled: !writable || repairing || anyPending,
            title: t('disableAllHint'),
            onClick: function () { controller.disableAll(); },
          }, t('disableAll')),
          h(P.Button, {
            variant: 'ghost',
            size: 'sm',
            disabled: !writable || repairing || anyPending,
            title: t('resetHint'),
            onClick: function () { controller.resetAll(); },
          }, t('resetAll')),
          h(P.Input, {
            className: 'spSwSearch',
            type: 'search',
            value: state.keyword,
            placeholder: t('search'),
            'aria-label': t('search'),
            onChange: function (event) { controller.setKeyword(event.target.value); },
          })),
        shown.length === 0
          ? h('p', { className: 'spSwEmpty' }, t('empty'))
          : h('ul', { className: 'spSwList' }, rows));
    }

    /**
     * 解析样式应注入的 document。
     *
     * 脚本隔离模式下工厂跑在隐藏的同源 iframe 里，而 React 树渲染在主页面：
     * CSS 若注入 iframe 的 head，面板在主页面上等于没有样式，且零报错。
     * 优先用承载页面的 document，取不到（非 iframe、跨域受限）再退回本 realm。
     */
    function resolveStyleDocument() {
      try {
        if (typeof window !== 'undefined' && window.parent && window.parent !== window && window.parent.document) {
          return window.parent.document;
        }
      } catch (e) {
        // 跨域访问 parent.document 会抛错：本 realm 是唯一能安全操作的目标
      }
      return document;
    }

    /**
     * 注册面板到插件管理页的 bundle 配置插槽。
     *
     * inject 面自带 ConfigForm：bundle 详情页渲染本插槽时不传 form 属性，
     * 只能在这里向宿主取，随后经 actions.form 交给面板；locale 的 form
     * 经 hooks.localeActive 暴露给宿主渲染的语言 hook。
     */
    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'superpowers: dictionaries');

      /* 注入面板样式。必须真注入：类名只写在 CSS 字符串里而不落进 <head>，
         面板会退回浏览器默认样式（16px 正文、无行高、无分隔线），且无任何报错。
         标记用宿主真实认的 data-plugin(owner) + data-path(path) 一对属性：宿主
         DocumentStyles 按这对键登记与回收，它不扫描 DOM 上已有的标签。
         回收由 ctx.effect 的 disposer 负责，重复 apply 时先复用同键节点避免叠加。 */
      if (typeof document !== 'undefined') {
        ctx.effect(() => {
          var doc = resolveStyleDocument();
          var tag = doc.querySelector('style[data-plugin=' + JSON.stringify(PACKAGE_NAME) + '][data-path=' + JSON.stringify(CSS_ID) + ']');
          if (!tag) {
            tag = doc.createElement('style');
            tag.dataset.plugin = PACKAGE_NAME;
            tag.dataset.path = CSS_ID;
            doc.head.appendChild(tag);
          }
          tag.textContent = CSS;
          return () => {
            tag.remove();
          };
        }, 'superpowers: panel styles');
      }

      /* 宿主语言选择器：读 locale 命名空间的 preference（volatile）。
         ConfigForm 自带 subscribe/getSnapshot，渲染器把它包成 useLocaleActive(selector) hook，
         面板侧只做 selector 映射（en -> 'en'，其余 -> 'zh'）。 */
      /* 这一页编辑的 locale 命名空间由别的插件拥有。按官方契约，跨命名空间的页面必须
         经 whileServed 挂载：未组合 owner 的部署因此完全看不到本页，而不是渲染出一个
         永远空的语言选择器。

         whileServed 是「任一命名空间就绪」语义（宿主实现用 namespaces.some），且
         register 只调用一次：把两个命名空间放进同一个数组，只 serve 一个时回调就会
         执行，另一个 form 取到 undefined，渲染出不可用的空控件。因此必须嵌套，
         外层等 superpowers、内层等 locale，两个都到位才注册。

         两个 form 都在最内层取：命名空间被 serve 之后 form 才存在。 */
      ctx.effect(() =>
        ctx.configForms.whileServed([SETTINGS_NAMESPACE], () =>
          ctx.configForms.whileServed(['locale'], () => {
            var form = ctx.configForms.get(SETTINGS_NAMESPACE);
            var localeForm = ctx.configForms.get('locale');
            return ctx.slots.inject('plugins.bundle.config', () =>
              ctx.slots.register(
                {
                  name: 'plugins.bundle.config',
                  key: PACKAGE_NAME,
                  locale: NS,
                  inject: () => ({ hooks: { localeActive: localeForm }, actions: { form } }),
                },
                SkillSwitchPanel,
              ),
            );
          }),
        ),
      );
    }

    exports.apply = apply;
    exports.inject = ['slots', 'configForms', 'locale'];
    exports.SkillSwitchPanel = SkillSwitchPanel;
    exports.SwitchPanelModel = SwitchPanelModel;
    exports.normalizeHostLanguage = normalizeHostLanguage;
    exports.SKILL_CATALOG = SKILL_CATALOG;
    return module.exports;
  },
});
