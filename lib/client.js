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
      intro: '逐个控制本包 15 个技能是否可用。关闭后模型看不到它，你也无法手动调用。立即生效，当前进行中的这一轮不受影响。',
      invocable: '启用',
      invocableHint: '关闭后该技能不再出现在模型可用技能目录中，skill 工具调用会被拒，也不再出现在斜杠命令补全与命令行技能清单里',
      search: '按名称或描述过滤技能',
      enableAll: '全部开启',
      disableAll: '全部关闭',
      resetAll: '恢复默认',
      resetHint: '清空禁言表，15 个技能全部回到默认开启',
      disableAllHint: '关闭全部：模型不再看到这些技能，你也无法手动调用',
      empty: '没有匹配的技能',
      writeFailed: '保存失败',
      hostUnavailable: '当前宿主未提供本插件的配置通道，开关暂不可用',

      langTitle: '技能介绍语言（用户「/」唤出菜单及模型可见）',
      langNote: '仅切换技能描述（用户输入「/」唤出与模型可见），技能正文保持英文原版。',
      langZh: '中文',
      langEn: 'English',
      langAuto: '跟随宿主（自动）',
      langUnsetHint: '未配置：当前跟随宿主界面语言（{lang}），可在上方显式切换。仅切换技能描述（用户「/」唤出与模型可见），技能正文保持英文原版。',
    };

    var en = {
      title: 'Skill switches',
      intro: 'Control whether each of the 15 skills in this bundle is available. Off means the model no longer sees it and you cannot invoke it by hand. Changes take effect immediately; the running turn is unaffected.',
      invocable: 'Enabled',
      invocableHint: 'Off removes the skill from the model catalog, rejects skill tool calls, and removes it from slash-command completion and the CLI skill list',
      search: 'Filter skills by name or description',
      enableAll: 'Enable all',
      disableAll: 'Disable all',
      resetAll: 'Restore defaults',
      resetHint: 'Clear the override table; all 15 skills return to enabled by default',
      disableAllHint: 'Turn everything off: the model no longer sees these skills and you cannot invoke them by hand',
      empty: 'No matching skill',
      writeFailed: 'Save failed',
      hostUnavailable: 'The Host does not expose this bundle configuration channel; switches are unavailable',

      langTitle: 'Skill introduction language (visible in "/" slash menu & model)',
      langNote: 'Switches only skill descriptions (visible when typing "/" and to the model); skill bodies stay the English originals.',
      langZh: '中文',
      langEn: 'English',
      langAuto: 'Follow host (auto)',
      langUnsetHint: 'Not set: follows host interface language ({lang}); switch explicitly above. Switches only skill descriptions (visible when typing "/" and to model); skill bodies stay English.',
    };

    /* 官方样式注入契约：宿主唯一实现是 dsh-client-ui-renderer 的
       src/client/styles/document-styles.ts，它认的标记是 data-plugin(owner) +
       data-path(path) 这一对属性，并且只回收自己 records 内的节点，不扫描 DOM。
       历史上这里曾用过一套宿主并不存在的旧标记 API（形如 data-plugin- 加后缀那种写法），
       写错的后果是
       样式节点永不被回收，卸载后残留在文档里。见下方第 66x 行处按真实标记的实现。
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
      '.spSwLangTitle{margin:0;font:var(--dsw-font-xs-strong-13);color:var(--dsw-alias-label-primary)}',
      '.spSwLangNote{margin:0;font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-tertiary);line-height:1.5}',
      '.spSwLangFailure{margin:0;font:var(--dsw-font-xxs-12);color:var(--dsw-alias-error)}',
      '.spSwSwitchLabel{white-space:nowrap;font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-secondary)}',
      '.spSwEmpty{margin:0;padding:24px 0;font:var(--dsw-font-xs-13);color:var(--dsw-alias-label-tertiary);text-align:center}',
      /* 窄屏：开关区落到文字下方 */
      '@media (max-width:600px){.spSwItem{flex-direction:column;gap:8px}}',
      '@media (prefers-reduced-motion:reduce){.spSw *{transition:none!important}}',
    ].join('\n');

    /**
     * 已知标准技能名白名单映射。
     */
    var KNOWN_SKILL_MAP = {};
    SKILL_CATALOG.forEach(function (skill) { KNOWN_SKILL_MAP[skill.name] = true; });

    /**
     * 读取禁言字典里某个技能是否被关闭。缺项与 falsy 一律视为开启。
     */
    function isBlocked(dictionary, name) {
      return !!dictionary && dictionary[name] === true;
    }

    /**
     * 容灾清洗并提取禁言字典。
     * 1. 过滤非合法技能名与原型污染键；
     * 2. 宽容识别非标真值（true, "true", 1, "1", "yes", "on", "disabled"）；
     * 3. 忽略假值（false, "false", 0, "no", "off" 等）。
     */
    function extractCleanDisabled(value) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return Object.create(null);
      }
      var clean = Object.create(null);
      Object.keys(value).forEach(function (key) {
        if (key === '__proto__' || key === 'constructor' || key === 'prototype') return;
        if (!KNOWN_SKILL_MAP[key]) return;
        var val = value[key];
        if (
          val === true ||
          val === 'true' ||
          val === 1 ||
          val === '1' ||
          val === 'yes' ||
          val === 'on' ||
          val === 'disabled'
        ) {
          clean[key] = true;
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
          if (!KNOWN_SKILL_MAP[k]) return true;
          if (rawDisabled[k] !== true) return true; // 非标准布尔值或残留假值
        }
      }
      var rawLang = value[LANGUAGE_FIELD];
      if (rawLang !== undefined && rawLang !== null && rawLang !== 'zh' && rawLang !== 'en') {
        return true;
      }
      return false;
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
        this.failures = {};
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
        if (this.scope !== nextScope) {
          this._bindScope(nextScope);
          this._cachedSnapshot = null;
          this._notify();
        }
      }

      subscribe(listener) {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
      }

      _notify() {
        this.listeners.forEach((fn) => {
          try { fn(); } catch (e) {}
        });
      }

      getSnapshot() {
        if (this._cachedSnapshot && this.scope && typeof this.scope.subscribe === 'function') {
          return this._cachedSnapshot;
        }

        var snap = (this.scope && typeof this.scope.getSnapshot === 'function')
          ? this.scope.getSnapshot()
          : { status: 'loading', writable: false, value: {} };

        var value = snap.value || {};
        var disabled = extractCleanDisabled(value[DISABLED_FIELD]);
        var language = readLanguage(value);
        var corrupted = isConfigCorrupted(value);

        this._cachedSnapshot = {
          status: snap.status || 'ready',
          writable: snap.writable !== false && snap.mode !== 'memory',
          disabled: disabled,
          language: language,
          langConfigured: language !== undefined,
          langValue: language !== undefined ? language : 'auto',
          keyword: this.keyword,
          corrupted: corrupted,
          pending: this.pending,
          failures: this.failures,
        };
        return this._cachedSnapshot;
      }

      buildRepairOps() {
        var snap = this.getSnapshot();
        var ops = [];
        var disabled = snap.disabled;
        Object.keys(disabled).forEach(function (name) {
          if (disabled[name] === true && KNOWN_SKILL_MAP[name]) {
            ops.push({ op: 'set', path: [DISABLED_FIELD, name], value: true });
          }
        });
        var rawValue = (this.scope && typeof this.scope.getSnapshot === 'function' ? this.scope.getSnapshot().value : {}) || {};
        var rawDisabled = rawValue[DISABLED_FIELD];
        if (rawDisabled && typeof rawDisabled === 'object' && !Array.isArray(rawDisabled)) {
          Object.keys(rawDisabled).forEach(function (k) {
            if (!disabled[k] || !KNOWN_SKILL_MAP[k]) {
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
        if (snap.language !== undefined) {
          ops.push({ op: 'set', path: [LANGUAGE_FIELD], value: snap.language });
        } else if (rawValue[LANGUAGE_FIELD] !== undefined) {
          ops.push({ op: 'unset', path: [LANGUAGE_FIELD] });
        }
        return ops;
      }

      async repairConfig(force) {
        var snap = this.getSnapshot();
        if ((!force && !snap.corrupted) || !snap.writable || !this.scope || this.scope.disposed) {
          return false;
        }
        if (this._repairing) return false;
        this._repairing = true;
        try {
          var ops = this.buildRepairOps();
          if (ops.length > 0) {
            return await this.scope.mutate(ops);
          }
        } catch (e) {
          console.error('[dsh-superpower] repairConfig failed:', e);
        } finally {
          this._repairing = false;
        }
        return false;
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
        var ops = [];
        list.forEach(function (name) {
          if (op === 'disable') {
            ops.push({ op: 'set', path: [DISABLED_FIELD, name], value: true });
          } else {
            ops.push({ op: 'unset', path: [DISABLED_FIELD, name] });
          }
        });
        return ops;
      }

      async _submit(names, ops) {
        if (!this.scope || this.scope.disposed || typeof this.scope.mutate !== 'function') {
          var err = new Error(this.t('hostUnavailable'));
          console.error('[dsh-superpower] form.mutate failed:', err);
          this._setFailures(names, this.t('writeFailed') + ': ' + err.message);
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
        names.forEach(function (name) {
          if (isPending) next[name] = true;
          else delete next[name];
        });
        this.pending = next;
        this._cachedSnapshot = null;
        this._notify();
      }

      _setFailures(names, message) {
        var next = Object.assign({}, this.failures);
        names.forEach(function (name) { next[name] = message; });
        this.failures = next;
        this._cachedSnapshot = null;
        this._notify();
      }

      _clearFailures(names) {
        var next = Object.assign({}, this.failures);
        var changed = false;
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
        return this.enableAll();
      }

      dispose() {
        if (this.unsubscribe) {
          this.unsubscribe();
          this.unsubscribe = null;
        }
        this.listeners.clear();
      }
    }

    /**
     * 技能开关面板 (View)。纯渲染视图，完全由 SwitchPanelModel 控制器驱动。
     *
     * props.actions.form 是本面板绑定的 ConfigForm 控制器。
     */
    function SkillSwitchPanel(props) {
      var t = props.t;
      var form = (props && props.actions && props.actions.form) || (props && props.form);
      /* useLocaleActive 的选择器收到的是 ConfigFormSnapshot（{status, value,
         revision, writable, ...}），不是裸配置值。以前直接读 v.preference，
         该字段恒为 undefined，于是宿主切英文时面板仍按中文回退。必须下钻到
         v.value 再取字段。 */
      var hostActive = props.useLocaleActive(function (v) {
        var raw = v && typeof v === 'object' && v.value && typeof v.value === 'object' ? v.value : v;
        return raw && raw.preference === 'en' ? 'en' : 'zh';
      });
      var allNames = SKILL_CATALOG.map(function (skill) { return skill.name; });

      var modelRef = React.useRef(null);
      if (!modelRef.current) {
        modelRef.current = new SwitchPanelModel(form, { t: t, allNames: allNames });
      } else {
        modelRef.current.updateScope(form);
      }

      React.useEffect(() => {
        /* 挂载后自检一次配置健康度：损坏则自动修复。
           必须真正调用——repairConfig 若无调用点，损坏配置会一直停在「已关闭」，
           用户看到的面板状态与磁盘真值长期不一致，且无任何提示。
           这里是安全的：repairConfig 内部有 corrupted/writable 判定与 _repairing
           重入锁，ops 为空时不写盘，修复成功后 corrupted 转 false 不会再次进入。 */
        if (modelRef.current) void modelRef.current.repairConfig();
        return () => {
          if (modelRef.current) modelRef.current.dispose();
        };
      }, []);

      var state = React.useSyncExternalStore(
        (listener) => modelRef.current.subscribe(listener),
        () => modelRef.current.getSnapshot()
      );
      var controller = modelRef.current;

      /* 挂载瞬间宿主若还是 loading（writable 为 false），上面的修复会静默返回
         false 且不会在就绪后补跑。等首次进入 ready 再补一次；用 ref 记住「已补
         过」，避免 status 抖动时重复触发。hook 必须排在条件返回之前。 */
      var repairedOnReadyRef = React.useRef(false);
      React.useEffect(function () {
        if (state.status !== 'ready' || repairedOnReadyRef.current) return;
        repairedOnReadyRef.current = true;
        if (modelRef.current) void modelRef.current.repairConfig();
      }, [state.status]);

      if (state.status !== 'ready') {
        return h('div', { className: 'spSw' },
          h('h4', { className: 'spSwTitle' }, t('title')),
          h('p', { className: 'spSwIntro' }, t('hostUnavailable')));
      }

      var disabled = state.disabled;
      var language = state.language;
      var langConfigured = state.langConfigured;
      var langValue = state.langValue;
      var langOptions = [
        { value: 'zh', label: t('langZh') },
        { value: 'en', label: t('langEn') },
        { value: 'auto', label: t('langAuto') },
      ];
      var writable = state.writable;

      var shown = controller.getVisibleSkills(hostActive);

      var rows = shown.map(function (skill) {
        var busy = !!state.pending[skill.name] || !writable;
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
        h('div', { className: 'spSwLangBar' },
          h('div', { className: 'spSwLangTitle' }, t('langTitle')),
          h(P.SegmentedControl, {
            id: 'spSwLang',
            label: t('langTitle'),
            value: langValue,
            options: langOptions,
            disabled: !writable || !!state.pending['language'],
            onChange: function (next) { controller.setLanguage(next); },
          }),
          !langConfigured
            ? h('p', { className: 'spSwLangNote' }, t('langUnsetHint', { lang: t(hostActive === 'en' ? 'langEn' : 'langZh') }))
            : h('p', { className: 'spSwLangNote' }, t('langNote')),
          state.failures['language'] ? h('span', { className: 'spSwLangFailure', role: 'alert' }, state.failures['language']) : null),

        h('div', { className: 'spSwBar' },
          h(P.Button, {
            variant: 'outline',
            size: 'sm',
            disabled: !writable,
            title: t('resetHint'),
            onClick: function () { controller.enableAll(); },
          }, t('enableAll')),
          h(P.Button, {
            variant: 'outline',
            size: 'sm',
            disabled: !writable,
            title: t('disableAllHint'),
            onClick: function () { controller.disableAll(); },
          }, t('disableAll')),
          h(P.Button, {
            variant: 'ghost',
            size: 'sm',
            disabled: !writable,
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
     * 注册面板到插件管理页的 bundle 配置插槽。
     *
     * inject 面自带 ConfigForm：bundle 详情页渲染本插槽时不传 form 属性，
     * 只能在这里向宿主取，随后经 hooks 区间合成 useSwitches 选择器 hook。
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
          var tag = document.querySelector('style[data-plugin=' + JSON.stringify(PACKAGE_NAME) + '][data-path=' + JSON.stringify(CSS_ID) + ']');
          if (!tag) {
            tag = document.createElement('style');
            tag.dataset.plugin = PACKAGE_NAME;
            tag.dataset.path = CSS_ID;
            document.head.appendChild(tag);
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

         两个 form 都在回调内取：superpowers 命名空间同样要等它被 serve 之后才存在。
         放在 whileServed 之外时，若 apply 执行时该命名空间尚未 serve，form 会是
         undefined 并被闭包永久捕获，之后即使就绪也不会重新取值——面板长期不可用。 */
      ctx.effect(() =>
        ctx.configForms.whileServed([SETTINGS_NAMESPACE, 'locale'], () => {
          var form = ctx.configForms.get(SETTINGS_NAMESPACE);
          var localeForm = ctx.configForms.get('locale');
          return ctx.slots.inject('plugins.bundle.config', () =>
            ctx.slots.register(
              {
                name: 'plugins.bundle.config',
                key: PACKAGE_NAME,
                locale: NS,
                inject: () => ({ hooks: { switches: form, localeActive: localeForm }, actions: { form } }),
              },
              SkillSwitchPanel,
            ),
          );
        }),
      );
    }

    exports.apply = apply;
    exports.inject = ['slots', 'configForms', 'locale'];
    exports.SwitchPanelModel = SwitchPanelModel;
    exports.SKILL_CATALOG = SKILL_CATALOG;
    return module.exports;
  },
});
