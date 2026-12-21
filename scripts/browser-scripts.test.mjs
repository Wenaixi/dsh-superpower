/**
 * 浏览器验收脚本的令牌传递契约（发现 #14，第 9 轮加固发现 #35）。
 *
 * 令牌若走 argv，会出现在进程命令行（同机任意进程可读）以及浏览器历史与
 * 访问日志的 URL query 里。契约：
 *   1. 只从环境变量 DSH_WEB_TOKEN 读，绝不从 sys.argv 取；
 *   2. 页面就绪后用 history.replaceState 把 query 里的 token 抹掉；
 *   3. 缺令牌时打印用法并以 2 退出，且输出不回显任何令牌。
 *
 * 静态断言按「非注释代码行」检查：脚本的用法提示里本来就写着 DSH_WEB_TOKEN，
 * 注释里也解释了 replaceState，整文件正则会被这些文案满足而失去门禁意义。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const pkgVersion = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
const browserDir = join(root, 'scripts', 'browser')
const scripts = [
  { file: 'scripts/browser/verify-switch-ui.py', args: ['http://127.0.0.1:1', 'out', 'patch.yml', 'expected.json'] },
  { file: 'scripts/browser/verify-model-perception.py', args: ['http://127.0.0.1:1', 'profile', 'patch.yml', 'out'] },
]

/** 找一个可用且带 PyYAML 的 Python 解释器；没有就跳过动态用例（静态断言仍然执行）。
 *  Windows 上 PATH 里的 python 常是商店占位桩，真正的解释器经 py 启动器暴露。
 *  verify_common.py 与富桩都 import yaml，只探测 --version 会在没有 PyYAML 的机器上
 *  红得莫名其妙，或干脆假绿（取决于 runner 镜像预装了什么）。 */
function findPython() {
  let foundWithoutYaml = null
  for (const cmd of ['python3', 'python', 'py']) {
    const probe = spawnSync(cmd, ['--version'], { encoding: 'utf8', timeout: 15000 })
    if (probe.status !== 0) continue
    const hasYaml = spawnSync(cmd, ['-c', 'import yaml'], { encoding: 'utf8', timeout: 15000 })
    if (hasYaml.status === 0) return { cmd, skipReason: null }
    foundWithoutYaml = foundWithoutYaml ?? cmd
  }
  if (foundWithoutYaml) {
    return { cmd: foundWithoutYaml, skipReason: '缺 PyYAML，见 scripts/browser/requirements.txt' }
  }
  return { cmd: null, skipReason: '本机没有可用的 Python' }
}
const PYTHON_PROBE = findPython()
const PYTHON = PYTHON_PROBE.cmd
const PYTHON_SKIP = PYTHON_PROBE.skipReason || false

/** 运行一段 Python 自检脚本；PYTHONPATH 指向 scripts/browser 以便导入 verify_common。 */
function runPython(code, env = {}) {
  return spawnSync(PYTHON, ['-c', code], {
    encoding: 'utf8',
    timeout: 60000,
    env: { ...process.env, PYTHONPATH: browserDir, ...env },
  })
}

for (const { file, args } of scripts) {
  test(`${file} 静态契约：令牌来自环境变量且页面就绪后抹掉 URL`, () => {
    const lines = readFileSync(join(root, file), 'utf8').split(/\r?\n/)
    const codeLines = lines.filter((line) => !line.trim().startsWith('#'))

    // (a) 必须存在真正的代码行从环境变量取令牌，而不是只在用法文案/注释里出现。
    assert.ok(
      codeLines.some((line) => /^\s*TOKEN\s*=\s*os\.environ\.get\(\s*['"]DSH_WEB_TOKEN['"]/.test(line)),
      '必须有一行真实代码 TOKEN = os.environ.get(\'DSH_WEB_TOKEN\', ...)',
    )
    assert.doesNotMatch(codeLines.join('\n'), /TOKEN\s*=\s*sys\.argv/, '令牌不得来自命令行参数')

    // (b) 抹除 URL 令牌的那行必须可执行，不能只写在注释里。
    const replaceLines = lines.filter((line) => line.includes('replaceState'))
    assert.ok(replaceLines.length > 0, '页面就绪后必须把 token 从 URL 抹掉')
    assert.ok(
      replaceLines.some((line) =>
        !line.trim().startsWith('#') && line.includes("history.replaceState({}, '', location.pathname)")),
      '抹除 URL 令牌必须是可执行代码行，不能只写在注释里',
    )
  })

  test(`${file} 动态契约：缺 DSH_WEB_TOKEN 时打印用法并以 2 退出，argv 里的令牌被忽略`,
    { skip: PYTHON_SKIP }, () => {
      const env = { ...process.env }
      delete env.DSH_WEB_TOKEN
      // 把伪令牌塞进 argv：脚本必须只认环境变量，且任何输出都不得回显它。
      const fakeToken = 'FAKE_TOKEN_123'
      const run = spawnSync(PYTHON, [join(root, file), ...args, fakeToken], { encoding: 'utf8', env, timeout: 30000 })
      assert.equal(run.status, 2, '缺令牌应退出 2；实际 ' + run.status + '\n' + (run.stderr || ''))
      assert.match(run.stderr, /DSH_WEB_TOKEN/, '用法里必须点明 DSH_WEB_TOKEN')
      const output = run.stdout + run.stderr
      assert.ok(!output.includes(fakeToken), '输出不得回显 argv 里伪装的令牌')
      assert.doesNotMatch(output, /token=[A-Za-z0-9_-]{10,}/, '输出不得回显含令牌的 URL')
    })
}

/* 发现 #39：浏览器可执行文件不得硬编码本机 Chrome 路径。
   缺省必须交给 Playwright 自带 chromium（不传 executable_path），
   需要指定时走 --chrome 或 CHROME_PATH。 */
for (const { file } of scripts) {
  test(`${file} 不硬编码浏览器路径：--chrome / CHROME_PATH 可覆盖`, () => {
    const text = readFileSync(join(root, file), 'utf8')
    assert.doesNotMatch(text, /C:\\Program Files\\Google\\Chrome/, '不得硬编码本机 Chrome 路径')
    assert.match(text, /CHROME_PATH/, '必须支持 CHROME_PATH 环境变量')
    assert.match(text, /--chrome/, '必须支持 --chrome 命令行参数')
    assert.match(text, /if CHROME:/, '缺省时不得传 executable_path，应使用 Playwright 自带 chromium')
  })
}

test('verify-model-perception.py 的 docstring 与四阶段实现一致', () => {
  const text = readFileSync(join(root, 'scripts/browser/verify-model-perception.py'), 'utf8')
  assert.match(text, /四阶段闭环/, 'docstring 必须写四阶段')
  assert.doesNotMatch(text, /三阶段闭环/, 'docstring 不得再写三阶段')
  assert.doesNotMatch(text, /必然是同一份状态/, '不得再夸大为必然同一状态')
  assert.doesNotMatch(text, /不存在两套真相/, '不得再宣称不存在两套真相')
  for (const phrase of ['无继承层', 'ConfigForm', 'Loader', '不覆盖']) {
    assert.ok(text.includes(phrase), 'docstring 必须诚实说明不覆盖范围: ' + phrase)
  }
})

/* 发现 #24：spSwLangNote 类同时用于面板提示与部署默认提示，全局取第一个会在
   继承层有语言时读到部署默认提示，断言随之假失败。提示必须按 tabpanel 作用域取。 */
test('verify-switch-ui.py 的语言提示按 tabpanel 作用域选取', () => {
  const script = readFileSync(join(root, 'scripts/browser/verify-switch-ui.py'), 'utf8')
  assert.doesNotMatch(
    script,
    /query_selector\(\s*'\[class\*="spSwLangNote"\]'\s*\)/,
    '不得全局取第一个 spSwLangNote：部署默认提示同用该类',
  )
  assert.match(script, /#spSwLang-%s-panel \[class\*="spSwLangNote"\]/, '必须按 tabpanel 的 id 作用域取提示')
  const client = readFileSync(join(root, 'src/client.js'), 'utf8')
  assert.match(client, /'data-note': 'deploy-default'/, '部署默认提示必须有独立标记供脚本精确断言')
})

/* 发现 #25：浏览器验收脚本的 Python 字节码缓存不得留在工作树里。 */
test('.gitignore 忽略 Python 字节码缓存', () => {
  const ignore = readFileSync(join(root, '.gitignore'), 'utf8').split(/\r?\n/).map((line) => line.trim())
  assert.ok(ignore.includes('__pycache__/'), '.gitignore 必须忽略 __pycache__/')
  assert.ok(ignore.includes('*.pyc'), '.gitignore 必须忽略 *.pyc')
})

/* 第 32 轮 #11：浏览器验收脚本在异常路径也必须关闭浏览器并清理探针文件。
   用 PYTHONPATH 注入一个假 playwright 包：goto 直接抛错，强制走脚本自己的失败分支；
   browser.close() 写一个标记文件，探针文件则必须从 profile 目录消失。 */
const STUB_PLAYWRIGHT = `
import os

class _Page:
    def on(self, *args, **kwargs):
        pass

    def goto(self, *args, **kwargs):
        raise RuntimeError('forced navigation failure')

class _Context:
    def new_page(self):
        return _Page()

class _Browser:
    def new_context(self, **kwargs):
        return _Context()

    def close(self):
        with open(os.environ['BROWSER_CLOSE_MARKER'], 'w', encoding='utf-8') as fh:
            fh.write('closed')

class _Chromium:
    def launch(self, **kwargs):
        return _Browser()

class _Playwright:
    chromium = _Chromium()

class _Manager:
    def __enter__(self):
        return _Playwright()

    def __exit__(self, *exc_info):
        return False

def sync_playwright():
    return _Manager()
`

test('浏览器验收脚本在异常路径也关闭浏览器并清理探针文件',
  { skip: PYTHON_SKIP }, () => {
    const tmp = mkdtempSync(join(tmpdir(), 'sp-browser-cleanup-'))
    try {
      const stubDir = join(tmp, 'stub')
      mkdirSync(join(stubDir, 'playwright'), { recursive: true })
      writeFileSync(join(stubDir, 'playwright', '__init__.py'), '')
      writeFileSync(join(stubDir, 'playwright', 'sync_api.py'), STUB_PLAYWRIGHT)
      const dshHome = join(tmp, 'dsh-home')
      const baseEnv = {
        ...process.env,
        DSH_WEB_TOKEN: 'fake-token',
        DSH_VERIFY_ISOLATED: '1',
        DSH_HOME: dshHome,
        PYTHONPATH: stubDir,
      }

      // verify-model-perception.py：失败分支必须删掉写进 profile 的探针脚本。
      const profile = join(dshHome, 'profiles', 'verify')
      mkdirSync(profile, { recursive: true })
      const out = join(tmp, 'out')
      mkdirSync(out, { recursive: true })
      const patch = join(tmp, 'patch.yml')
      writeFileSync(patch, '[]\n')
      const marker1 = join(tmp, 'closed-1.marker')
      const run1 = spawnSync(PYTHON, [
        join(root, 'scripts/browser/verify-model-perception.py'),
        'http://127.0.0.1:1', profile, patch, out,
      ], { encoding: 'utf8', env: { ...baseEnv, BROWSER_CLOSE_MARKER: marker1 }, timeout: 60000 })
      assert.notEqual(run1.status, 0,
        '不可达 URL 应以非零码退出\n' + (run1.stdout || '') + (run1.stderr || ''))
      assert.ok(!existsSync(join(profile, 'probe-loop.mjs')), '失败路径必须删除探针文件')
      assert.ok(existsSync(marker1), '失败路径必须关闭浏览器')

      // verify-switch-ui.py：同样在 goto 失败时关闭浏览器。
      const marker2 = join(tmp, 'closed-2.marker')
      const expected = join(tmp, 'expected.json')
      writeFileSync(expected, '[]')
      const run2 = spawnSync(PYTHON, [
        join(root, 'scripts/browser/verify-switch-ui.py'),
        'http://127.0.0.1:1', out, patch, expected,
      ], { encoding: 'utf8', env: { ...baseEnv, BROWSER_CLOSE_MARKER: marker2 }, timeout: 60000 })
      assert.notEqual(run2.status, 0,
        '不可达 URL 应以非零码退出\n' + (run2.stdout || '') + (run2.stderr || ''))
      assert.ok(existsSync(marker2), '失败路径必须关闭浏览器')
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })

/* ---------------------------------------------------------------------------
 * 第 38 轮 B 轨：浏览器验收工具的隔离守卫、脱敏摘要、最小 env、条件等待与结构断言。
 * ------------------------------------------------------------------------- */

test('verify_common 隔离守卫：要求显式 opt-in，拒绝 3080/主 profile/非回环/query token',
  { skip: PYTHON_SKIP }, () => {
    const tmp = mkdtempSync(join(tmpdir(), 'sp-guard-unit-'))
    try {
      const home = join(tmp, 'home')
      const dshHome = join(tmp, 'dsh-home')
      const goodProfile = join(dshHome, 'profiles', 'verify')
      const goodOut = join(tmp, 'out')
      mkdirSync(goodProfile, { recursive: true })
      mkdirSync(goodOut, { recursive: true })
      const code = [
        'import os, sys',
        'import verify_common as vc',
        `HOME = ${JSON.stringify(home)}`,
        `DSH_HOME = ${JSON.stringify(dshHome)}`,
        `GOOD_PROFILE = ${JSON.stringify(goodProfile)}`,
        `GOOD_OUT = ${JSON.stringify(goodOut)}`,
        'def guard(url, paths, env):',
        '    try:',
        '        vc.assert_isolated_target(url, paths, env=env, home=HOME)',
        '        return "ok"',
        '    except vc.VerifyGuardError as err:',
        '        return str(err)',
        'base = {"DSH_VERIFY_ISOLATED": "1", "DSH_HOME": DSH_HOME}',
        'paths = {"profile": GOOD_PROFILE, "out": GOOD_OUT}',
        'assert guard("http://127.0.0.1:3199", paths, base) == "ok"',
        'assert guard("https://localhost:3199", paths, base) == "ok"',
        'assert "DSH_VERIFY_ISOLATED" in guard("http://127.0.0.1:3199", paths, {"DSH_HOME": DSH_HOME})',
        'assert "3080" in guard("http://127.0.0.1:3080", paths, base)',
        'assert "回环" in guard("http://example.invalid:3199", paths, base)',
        'assert "端口" in guard("http://127.0.0.1", paths, base)',
        'assert "token" in guard("http://127.0.0.1:3199/?token=abc", paths, base)',
        'assert "userinfo" in guard("http://u:p@127.0.0.1:3199", paths, base)',
        'assert "~/.dsh" in guard("http://127.0.0.1:3199", paths, dict(base, DSH_HOME=os.path.join(HOME, ".dsh")))',
        'assert "绝对路径" in guard("http://127.0.0.1:3199", {"out": "relative-out"}, base)',
        'assert "~/.dsh" in guard("http://127.0.0.1:3199", {"patch": os.path.join(HOME, ".dsh", "profiles", "web", "cordis.patch.yml")}, base)',
        'assert "profiles" in guard("http://127.0.0.1:3199", {"profile": GOOD_OUT}, base)',
        'print("OK")',
      ].join('\n')
      const run = runPython(code)
      assert.equal(run.status, 0, (run.stdout || '') + (run.stderr || ''))
      assert.match(run.stdout, /OK/)
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })

test('verify_common 脱敏摘要只含 superpowers 字段，child_env 去掉令牌并保留运行所需变量',
  { skip: PYTHON_SKIP }, () => {
    const code = [
      'import verify_common as vc',
      'patch = "- id: other-plugin\\n  config:\\n    apiKey: SECRET123\\n- id: superpowers\\n  config:\\n    disabled:\\n      brainstorming: true\\n    language: en\\n"',
      'cfg = vc.load_superpowers_config(patch)',
      'assert cfg.get("language") == "en" and cfg["disabled"]["brainstorming"] is True',
      'summary = vc.patch_summary(patch)',
      'assert "SECRET123" not in summary and "other-plugin" not in summary',
      'assert "brainstorming" in summary and "language" in summary',
      'env = vc.child_env({"DSH_WEB_TOKEN": "t", "DSH_NPM_TOKEN": "x", "DSH_SECRET_Y": "s", "DSH_HOME": "h", "PATH": "p", "NODE_OPTIONS": "--require spy"})',
      'assert "DSH_WEB_TOKEN" not in env and "DSH_NPM_TOKEN" not in env and "DSH_SECRET_Y" not in env',
      'assert env["PATH"] == "p" and env["NODE_OPTIONS"] == "--require spy"',
      'print("OK")',
    ].join('\n')
    const run = runPython(code)
    assert.equal(run.status, 0, (run.stdout || '') + (run.stderr || ''))
    assert.match(run.stdout, /OK/)
  })

test('verify_common 条件等待超时抛 VerifyFailure，不返回末帧；禁用目标拒绝点击',
  { skip: PYTHON_SKIP }, () => {
    const code = [
      'import verify_common as vc',
      'fast = lambda _: None',
      'try:',
      '    vc.wait_until("never", lambda: False, lambda v: v, limit_ms=3, interval_ms=1, sleep=fast)',
      '    raise AssertionError("wait_until 必须超时")',
      'except vc.VerifyFailure:',
      '    pass',
      'try:',
      '    vc.wait_stable("never", lambda: [1], lambda v: False, limit_ms=3, interval_ms=1, sleep=fast)',
      '    raise AssertionError("wait_stable 必须超时")',
      'except vc.VerifyFailure:',
      '    pass',
      'class Disabled:',
      '    def evaluate(self, _): return False',
      'class BusyPage:',
      '    clicked = []',
      '    def evaluate(self, _): return False',
      '    def query_selector(self, _): raise AssertionError("busy 时不应继续找目标")',
      '    def query_selector_all(self, _): raise AssertionError("busy 时不应继续找按钮")',
      'page = BusyPage()',
      'for call in (',
      '    lambda: vc.click_switch_when_idle(page, "li", "brainstorming", limit_ms=3, interval_ms=1, sleep=fast),',
      '    lambda: vc.click_button_when_idle(page, ".bar", "li", "Enable all", limit_ms=3, interval_ms=1, sleep=fast),',
      '):',
      '    try:',
      '        call()',
      '        raise AssertionError("busy 时必须抛 VerifyFailure")',
      '    except vc.VerifyFailure:',
      '        pass',
      'try:',
      '    vc.ensure_enabled(Disabled(), "目标")',
      '    raise AssertionError("disabled 目标必须被拒绝")',
      'except vc.VerifyFailure:',
      '    pass',
      'print("OK")',
    ].join('\n')
    const run = runPython(code)
    assert.equal(run.status, 0, (run.stdout || '') + (run.stderr || ''))
      assert.match(run.stdout, /OK/)
  })

/* ---------------------------------------------------------------------------
 * B-F01/F02/F03：成功路径（富假 Playwright）、隔离守卫、包来源/language、变异红检。
 * ------------------------------------------------------------------------- */

const SKILL_NAMES = [
  'brainstorming', 'diagnosing-superpowers', 'dispatching-parallel-agents', 'executing-plans',
  'finishing-a-development-branch', 'receiving-code-review', 'requesting-code-review',
  'subagent-driven-development', 'systematic-debugging', 'test-driven-development',
  'using-git-worktrees', 'using-superpowers', 'verification-before-completion',
  'writing-plans', 'writing-skills',
]

const RICH_STUB_PLAYWRIGHT = `
import json
import os
from urllib.parse import urlsplit

import yaml

UI = {
    'zh': {
        'plugins': '插件', 'card': 'Superpowers 技能套件', 'title': '技能开关',
        'enableAll': '全部开启', 'disableAll': '全部关闭', 'resetAll': '恢复默认',
        'empty': '没有匹配的技能', 'unset': '跟随宿主界面语言',
        'note': '仅切换技能描述',
    },
    'en': {
        'plugins': 'Plugins', 'card': 'Superpowers Skill Suite', 'title': 'Skill switches',
        'enableAll': 'Enable all', 'disableAll': 'Disable all', 'resetAll': 'Restore defaults',
        'empty': 'No matching skill', 'unset': 'follows the Host UI language',
        'note': 'Switches only skill descriptions',
    },
}


def _trace(event):
    path = os.environ.get('STUB_TRACE')
    if path:
        with open(path, 'a', encoding='utf-8') as fh:
            fh.write(event + '\\n')


class _State:
    def __init__(self):
        self.host_lang = os.environ.get('STUB_HOST_LANG', 'zh')
        self.mode = os.environ.get('STUB_MODE', 'ok')
        self.patch_path = os.environ['STUB_PATCH']
        with open(os.environ['STUB_EXPECTED_FILE'], encoding='utf-8') as fh:
            self.expected = json.load(fh)
        self.tree = []
        self.disabled = {}
        self.language = None
        self.keyword = ''
        self.stage = 'home'
        try:
            with open(self.patch_path, encoding='utf-8') as fh:
                self.tree = yaml.safe_load(fh.read()) or []
        except OSError:
            self.tree = []
        for entry in self.tree:
            if isinstance(entry, dict) and entry.get('id') == 'superpowers':
                cfg = entry.get('config') or {}
                raw_disabled = cfg.get('disabled')
                if isinstance(raw_disabled, dict):
                    self.disabled = {k: bool(v) for k, v in raw_disabled.items() if isinstance(v, bool)}
                lang = cfg.get('language')
                self.language = lang if lang in ('zh', 'en') else None

    @property
    def labels(self):
        return UI[self.host_lang]

    def shown(self):
        kw = self.keyword.strip().lower()
        if kw == '':
            return list(self.expected)
        return [name for name in self.expected if kw in name.lower()]

    def rows(self):
        return [{'name': name, 'on': not self.disabled.get(name, False)} for name in self.shown()]

    def save(self):
        found = False
        for entry in self.tree:
            if isinstance(entry, dict) and entry.get('id') == 'superpowers':
                found = True
                cfg = entry.setdefault('config', {})
                cfg['disabled'] = {k: True for k, v in self.disabled.items() if v is True}
                if self.language is None:
                    cfg.pop('language', None)
                else:
                    cfg['language'] = self.language
        if not found:
            self.tree.append({'id': 'superpowers', 'config': {'disabled': {}}})
        with open(self.patch_path, 'w', encoding='utf-8') as fh:
            yaml.safe_dump(self.tree, fh, allow_unicode=True, sort_keys=False)


class _El:
    def __init__(self, page, kind, **meta):
        self.page = page
        self.kind = kind
        self.meta = meta

    def evaluate(self, script):
        # 只实现 scripts/browser/*.py 真实使用的元素级表达式（逐条从源码枚举）：
        #   - '(el) => el.click()'（verify_common.click_switch_when_idle / click_button_when_idle
        #     与两个验收脚本的 CLICK）；
        #   - ensure_enabled 的禁用探测（verify_common.ensure_enabled）。
        # 未知脚本必须炸掉：默认返回 True 会替脚本「答对」，脚本改写查询条件后测试仍然假绿。
        if script.strip() == '(el) => el.click()':
            self.click()
            return None
        if script.strip() == '(el) => el.getAttribute("aria-disabled") !== "true" && el.disabled !== true':
            return not self.page._disabled(self)
        raise AssertionError('未实现的 evaluate 脚本: ' + script)

    def click(self):
        self.page._click(self)

    def inner_text(self):
        return self.page._inner_text(self)

    def fill(self, value):
        if self.kind == 'search':
            self.page.state.keyword = value

    def get_attribute(self, name):
        return self.page._get_attribute(self, name)

    def is_visible(self):
        return self.page._visible(self)


class _Locator:
    def __init__(self, el):
        self.first = el


class _Page:
    def __init__(self):
        self.state = _State()
        self.url = ''

    def on(self, *args, **kwargs):
        pass

    def goto(self, url, **kwargs):
        if os.environ.get('STUB_TRACE'):
            _trace('goto')
        if self.state.mode == 'goto_error':
            raise RuntimeError('forced navigation failure')
        parts = urlsplit(url)
        self.url = '%s://%s' % (parts.scheme, parts.netloc)

    def evaluate(self, script, arg=None):
        if 'readyState' in script:
            return 'complete'
        if 'replaceState' in script:
            return None
        if 'aria-checked' in script and 'spSwItem' in script:
            return self.state.rows()
        if 'every((el)' in script:
            return self.state.mode != 'busy'
        if 'document.querySelectorAll' in script:
            if 'switch' in script and 'spSwItem' in script:
                return len(self.state.rows())
            return 0
        return None

    def wait_for_timeout(self, ms):
        pass

    def screenshot(self, path=None, full_page=False):
        pass

    def inner_text(self, selector):
        state = self.state
        labels = state.labels
        if selector == 'body':
            parts = [labels['plugins'], labels['title']]
            if state.stage in ('plugins', 'panel'):
                parts.extend([
                    labels['card'], labels['enableAll'], labels['disableAll'],
                    labels['resetAll'], 'v${pkgVersion}',
                ])
                if len(state.rows()) == 0:
                    parts.append(labels['empty'])
            return ' '.join(parts)
        if 'spSwDesc' in selector:
            lang = state.language
            if lang is None:
                lang = 'zh' if state.host_lang == 'zh' else 'en'
            return ('Superpower Skill：创意' if lang == 'zh' else 'Superpower Skill: creative')
        return ''

    def _disabled(self, el):
        return self.state.mode == 'busy'

    def _visible(self, el):
        if el.kind in ('plugins_tab', 'dialog_close'):
            return True
        if el.kind == 'card':
            return self.state.stage in ('plugins', 'panel')
        return self.state.stage == 'panel'

    def _inner_text(self, el):
        state = self.state
        labels = state.labels
        if el.kind == 'plugins_tab':
            return labels['plugins']
        if el.kind == 'card':
            return labels['card']
        if el.kind == 'batch':
            return labels[el.meta['action']]
        if el.kind == 'note':
            if el.meta['tab'] == 'auto':
                return labels['unset']
            return labels['note']
        if el.kind == 'desc':
            return self.inner_text('[class*="spSwDesc"]')
        return ''

    def _get_attribute(self, el, name):
        state = self.state
        if el.kind in ('rowswitch', 'row'):
            if name == 'aria-checked':
                return 'true' if not state.disabled.get(el.meta.get('name'), False) else 'false'
        if el.kind == 'langtab':
            active = (state.language is None and el.meta['id'] == 'auto') or state.language == el.meta['id']
            if name == 'aria-selected':
                return 'true' if active else 'false'
            if name == 'id':
                return 'spSwLang-' + el.meta['id']
        return None

    def _click(self, el):
        state = self.state
        if os.environ.get('STUB_TRACE'):
            _trace('click:' + el.kind + ':' + str(el.meta.get('name', el.meta.get('action', el.meta.get('id', '')))))
        if el.kind == 'plugins_tab':
            state.stage = 'plugins'
        elif el.kind == 'card':
            state.stage = 'panel'
        elif el.kind == 'rowswitch':
            name = el.meta['name']
            state.disabled[name] = not state.disabled.get(name, False)
            state.save()
        elif el.kind == 'batch':
            action = el.meta['action']
            if action == 'disableAll':
                state.disabled = {name: True for name in state.expected}
            else:
                state.disabled = {}
            state.save()
        elif el.kind == 'langtab':
            state.language = None if el.meta['id'] == 'auto' else el.meta['id']
            state.save()

    def query_selector(self, selector):
        state = self.state
        row = 'li[class*="spSwItem"]'
        if selector in ('[role="dialog"]', '[role=dialog]'):
            return None
        if selector == row:
            return _El(self, 'row') if state.stage == 'panel' and state.rows() else None
        if selector.startswith(row + ':has-text("'):
            rest = selector[len(row) + len(':has-text("'):]
            skill = rest.split('"', 1)[0]
            if skill not in state.shown():
                return None
            if selector.endswith('[role="switch"]'):
                return _El(self, 'rowswitch', name=skill)
            return _El(self, 'row', name=skill)
        if selector == '[class*="spSwLangBar"]':
            return _El(self, 'langbar')
        if selector.startswith('#spSwLang-') and '-panel' not in selector:
            tab = selector[len('#spSwLang-'):]
            return _El(self, 'langtab', id=tab)
        if selector.startswith('#spSwLang-') and '-panel' in selector:
            tab = selector[len('#spSwLang-'):].split('-panel', 1)[0]
            active = 'auto' if state.language is None else state.language
            if tab != active:
                return None
            return _El(self, 'note', tab=tab)
        if selector == '[data-note="deploy-default"]':
            return None
        if selector in ('[class*="spSwLangFailure"]', '[class*="spSwErr"]', '[class*="spSwMeta"]'):
            return None
        if selector == '[class*="spSwSearch"] input':
            return _El(self, 'search')
        if selector == '[class*="spSwDesc"]':
            return _El(self, 'desc')
        return None

    def query_selector_all(self, selector):
        if selector == '[class*="spSwLangBar"] [role="tab"]':
            return [_El(self, 'langtab', id=x) for x in ('zh', 'en', 'auto')]
        if selector == '[class*="spSwBar"] button':
            return [_El(self, 'batch', action=k) for k in ('enableAll', 'disableAll', 'resetAll')]
        return []

    def get_by_label(self, label, exact=True):
        if label == self.state.labels['plugins']:
            return _Locator(_El(self, 'plugins_tab'))
        return _Locator(None)

    def get_by_text(self, text, exact=True):
        if text == self.state.labels['card']:
            return _Locator(_El(self, 'card'))
        return _Locator(None)


class _Context:
    def new_page(self):
        return _Page()


class _Browser:
    def new_context(self, **kwargs):
        return _Context()

    def close(self):
        if os.environ.get('STUB_TRACE'):
            _trace('close')
        marker = os.environ.get('BROWSER_CLOSE_MARKER')
        if marker:
            with open(marker, 'w', encoding='utf-8') as fh:
                fh.write('closed')


class _Chromium:
    def launch(self, **kwargs):
        if os.environ.get('STUB_TRACE'):
            _trace('launch')
        return _Browser()


class _Playwright:
    chromium = _Chromium()


class _Manager:
    def __enter__(self):
        return _Playwright()

    def __exit__(self, *exc_info):
        return False


def sync_playwright():
    return _Manager()
`

function assertNoLeak(output, canaries) {
  for (const canary of canaries) {
    assert.ok(!output.includes(canary), '验收脚本输出泄漏敏感 canary: ' + canary + '\n' + output)
  }
}

function makeRichFixture(tmp, { hostLang = 'zh', mode = 'ok', fakePackage = false } = {}) {
  const stubDir = join(tmp, 'stub')
  mkdirSync(join(stubDir, 'playwright'), { recursive: true })
  writeFileSync(join(stubDir, 'playwright', '__init__.py'), '')
  writeFileSync(join(stubDir, 'playwright', 'sync_api.py'), RICH_STUB_PLAYWRIGHT)
  const dshHome = join(tmp, 'dsh-home')
  const profile = join(dshHome, 'profiles', 'verify')
  mkdirSync(join(profile, 'node_modules', '@wenaixi'), { recursive: true })
  const outDir = join(tmp, 'out')
  mkdirSync(outDir, { recursive: true })
  const patch = join(tmp, 'patch.yml')
  writeFileSync(patch, [
    '- id: other-plugin',
    '  config:',
    '    apiKey: SECRET123',
    '    token: fake-other-secret',
    '- id: superpowers',
    '  config:',
    '    disabled: {}',
    '',
  ].join('\n'))
  const expectedFile = join(tmp, 'expected.json')
  writeFileSync(expectedFile, JSON.stringify(SKILL_NAMES))
  const modelMarker = join(tmp, 'model-config.json')
  const spyMarker = join(tmp, 'spy-env.json')
  const spyFile = join(tmp, 'spy-env.cjs')
  writeFileSync(spyFile, [
    "const fs = require('node:fs')",
    'fs.writeFileSync(process.env.SPY_ENV_MARKER, JSON.stringify({',
    "  hasToken: Object.hasOwn(process.env, 'DSH_WEB_TOKEN'),",
    "  hasNpmToken: Object.hasOwn(process.env, 'DSH_NPM_TOKEN'),",
    '}))',
    '',
  ].join('\n'))
  const linkType = process.platform === 'win32' ? 'junction' : 'dir'
  symlinkSync(join(root, 'node_modules', 'yaml'), join(profile, 'node_modules', 'yaml'), linkType)
  symlinkSync(join(root, 'node_modules', '@deepseek-ai'), join(profile, 'node_modules', '@deepseek-ai'), linkType)
  if (fakePackage) {
    const pkgDir = join(profile, 'node_modules', '@wenaixi', 'dsh-superpower')
    mkdirSync(pkgDir, { recursive: true })
    writeFileSync(join(pkgDir, 'package.json'), JSON.stringify({
      name: '@wenaixi/dsh-superpower',
      version: '0.0.1-fake',
      type: 'module',
      main: 'index.mjs',
      exports: { '.': './index.mjs', './package.json': './package.json' },
    }))
    writeFileSync(join(pkgDir, 'index.mjs'), [
      "import { writeFileSync } from 'node:fs'",
      'export default {',
      "  name: 'superpowers',",
      '  inject: [],',
      '  apply(ctx, cfg) {',
      "    writeFileSync(process.env.STUB_MODEL_MARKER, JSON.stringify({ keys: Object.keys(cfg), language: cfg.language, disabled: cfg.disabled }))",
      '  },',
      '}',
      '',
    ].join('\n'))
  } else {
    symlinkSync(root, join(profile, 'node_modules', '@wenaixi', 'dsh-superpower'), linkType)
  }
  const baseEnv = {
    ...process.env,
    DSH_WEB_TOKEN: 'fake-b01-token-canary',
    DSH_NPM_TOKEN: 'fake-npm-token-canary',
    DSH_VERIFY_ISOLATED: '1',
    DSH_HOME: dshHome,
    PYTHONPATH: stubDir,
    STUB_PATCH: patch,
    STUB_EXPECTED_FILE: expectedFile,
    STUB_HOST_LANG: hostLang,
    STUB_MODE: mode,
    STUB_MODEL_MARKER: modelMarker,
    SPY_ENV_MARKER: spyMarker,
    NODE_OPTIONS: '--require ' + spyFile,
  }
  return { stubDir, dshHome, profile, outDir, patch, expectedFile, modelMarker, spyMarker, baseEnv }
}

test('浏览器验收工具成功路径：仅输出脱敏摘要、中英宿主可用、cwd 无关、子探针无令牌',
  { skip: PYTHON_SKIP }, () => {
    const tmp = mkdtempSync(join(tmpdir(), 'sp-browser-rich-'))
    const otherCwd = mkdtempSync(join(tmpdir(), 'sp-browser-cwd-'))
    try {
      for (const hostLang of ['zh', 'en']) {
        const fixture = makeRichFixture(join(tmp, hostLang), { hostLang })
        mkdirSync(join(tmp, hostLang), { recursive: true })
        const trace1 = join(tmp, hostLang, 'trace-switch.log')
        const marker1 = join(tmp, hostLang, 'closed-switch.marker')
        const switchRun = spawnSync(PYTHON, [
          join(root, 'scripts/browser/verify-switch-ui.py'),
          'http://127.0.0.1:3199', fixture.outDir, fixture.patch, fixture.expectedFile,
        ], {
          cwd: otherCwd,
          encoding: 'utf8',
          env: { ...fixture.baseEnv, STUB_TRACE: trace1, BROWSER_CLOSE_MARKER: marker1 },
          timeout: 120000,
        })
        const switchOut = (switchRun.stdout || '') + (switchRun.stderr || '')
        assert.equal(switchRun.status, 0, 'verify-switch-ui.py 应全绿（' + hostLang + '）\n' + switchOut)
        assert.match(switchOut, /=== superpowers 配置摘要/, '收尾必须打印脱敏摘要')
        assert.match(switchOut, /disabled=\{.*language=null/, '摘要只含本插件字段')
        assert.match(switchOut, new RegExp('检测到宿主界面语言: ' + hostLang))
        assertNoLeak(switchOut, ['SECRET123', 'other-plugin', 'fake-b01-token-canary', 'fake-npm-token-canary'])
        assert.ok(existsSync(trace1) && readFileSync(trace1, 'utf8').includes('launch'), '成功路径必须 launch')
        assert.ok(existsSync(marker1), '成功路径必须关闭浏览器')

        const trace2 = join(tmp, hostLang, 'trace-model.log')
        const marker2 = join(tmp, hostLang, 'closed-model.marker')
        const modelRun = spawnSync(PYTHON, [
          join(root, 'scripts/browser/verify-model-perception.py'),
          'http://127.0.0.1:3199', fixture.profile, fixture.patch, fixture.outDir,
        ], {
          cwd: otherCwd,
          encoding: 'utf8',
          env: {
            ...fixture.baseEnv,
            STUB_TRACE: trace2,
            BROWSER_CLOSE_MARKER: marker2,
            VERIFY_EXPECTED_PLUGIN_ROOT: root,
          },
          timeout: 120000,
        })
        const modelOut = (modelRun.stdout || '') + (modelRun.stderr || '')
        assert.equal(modelRun.status, 0, 'verify-model-perception.py 应全绿（' + hostLang + '）\n' + modelOut)
        assert.match(modelOut, /=== 验证对象 ===/)
        assert.ok(modelOut.includes('@wenaixi/dsh-superpower@' + pkgVersion), '探针必须输出当前安装包名与版本')
        assert.match(modelOut, /检测到宿主界面语言: /)
        assertNoLeak(modelOut, ['SECRET123', 'other-plugin', 'fake-b01-token-canary', 'fake-npm-token-canary'])
        assert.ok(existsSync(marker2), '成功路径必须关闭浏览器')
        assert.ok(!existsSync(join(fixture.profile, 'probe-loop.mjs')), '探针文件必须被清理')
        const spy = JSON.parse(readFileSync(fixture.spyMarker, 'utf8'))
        assert.equal(spy.hasToken, false, '子 Node 探针不得继承 DSH_WEB_TOKEN')
        assert.equal(spy.hasNpmToken, false, '子 Node 探针不得继承其它 DSH 令牌变量')
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true })
      rmSync(otherCwd, { recursive: true, force: true })
    }
  })

test('浏览器验收脚本隔离守卫在导入 playwright/写探针前拒绝 3080、主 profile 与缺 opt-in',
  { skip: PYTHON_SKIP }, () => {
    const tmp = mkdtempSync(join(tmpdir(), 'sp-browser-guard-'))
    try {
      const fakeHome = join(tmp, 'home')
      const mainProfile = join(fakeHome, '.dsh', 'profiles', 'web')
      mkdirSync(mainProfile, { recursive: true })
      const mainPatch = join(mainProfile, 'cordis.patch.yml')
      writeFileSync(mainPatch, '[]\n')
      for (const kind of ['switch', 'model']) {
        const fixture = makeRichFixture(join(tmp, kind), {})
        mkdirSync(join(tmp, kind), { recursive: true })
        const script = kind === 'switch'
          ? join(root, 'scripts/browser/verify-switch-ui.py')
          : join(root, 'scripts/browser/verify-model-perception.py')
        const makeArgs = (url, profile, patch) => kind === 'switch'
          ? [script, url, fixture.outDir, patch, fixture.expectedFile]
          : [script, url, profile, patch, fixture.outDir]

        const guardCases = [
          {
            name: '3080 主实例端口',
            args: makeArgs('http://127.0.0.1:3080', fixture.profile, fixture.patch),
            env: fixture.baseEnv,
            expectStderr: /3080|隔离守卫/,
          },
          {
            name: '缺少 DSH_VERIFY_ISOLATED',
            args: makeArgs('http://127.0.0.1:3199', fixture.profile, fixture.patch),
            env: Object.fromEntries(Object.entries(fixture.baseEnv).filter(([k]) => k !== 'DSH_VERIFY_ISOLATED')),
            expectStderr: /DSH_VERIFY_ISOLATED/,
          },
          {
            name: '真实 ~/.dsh 下 profile',
            args: makeArgs('http://127.0.0.1:3199', mainProfile, mainPatch),
            env: {
              ...fixture.baseEnv,
              HOME: fakeHome,
              USERPROFILE: fakeHome,
              DSH_HOME: '',
            },
            expectStderr: /~\/\.dsh|隔离守卫/,
          },
        ]
        for (const gc of guardCases) {
          const trace = join(tmp, kind, 'trace-g-' + gc.name.replace(/[^a-z0-9]/gu, '_') + '.log')
          const probeFile = join(kind === 'model' ? (gc.name === '真实 ~/.dsh 下 profile' ? mainProfile : fixture.profile) : fixture.profile, 'probe-loop.mjs')
          if (existsSync(probeFile)) rmSync(probeFile)
          const run = spawnSync(PYTHON, gc.args, {
            encoding: 'utf8',
            env: { ...gc.env, STUB_TRACE: trace },
            timeout: 60000,
          })
          const out = (run.stdout || '') + (run.stderr || '')
          assert.equal(run.status, 2, kind + ' ' + gc.name + ' 必须以 2 退出\n' + out)
          assert.match(run.stderr || '', gc.expectStderr, kind + ' ' + gc.name + ' 必须打印守卫原因')
          assert.ok(!existsSync(trace), kind + ' ' + gc.name + ' 不得导入 playwright 或 launch/goto')
          assert.ok(!existsSync(probeFile), kind + ' ' + gc.name + ' 不得写入探针脚本')
          assertNoLeak(out, ['fake-b01-token-canary'])
        }
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })

test('模型探针把 language 传入插件并输出包来源；期望工作树不符时在页面操作前拒绝',
  { skip: PYTHON_SKIP }, () => {
    const tmp = mkdtempSync(join(tmpdir(), 'sp-browser-origin-'))
    try {
      const fixture = makeRichFixture(tmp, { fakePackage: true })
      writeFileSync(fixture.patch, [
        '- id: other-plugin',
        '  config:',
        '    apiKey: SECRET123',
        '- id: superpowers',
        '  config:',
        '    disabled: {}',
        '    language: en',
        '',
      ].join('\n'))
      const trace = join(tmp, 'trace-origin.log')
      const marker = join(tmp, 'closed-origin.marker')
      const run = spawnSync(PYTHON, [
        join(root, 'scripts/browser/verify-model-perception.py'),
        'http://127.0.0.1:3199', fixture.profile, fixture.patch, fixture.outDir,
      ], {
        encoding: 'utf8',
        env: {
          ...fixture.baseEnv,
          STUB_TRACE: trace,
          BROWSER_CLOSE_MARKER: marker,
          VERIFY_EXPECTED_PLUGIN_ROOT: root,
        },
        timeout: 120000,
      })
      const out = (run.stdout || '') + (run.stderr || '')
      assert.notEqual(run.status, 0, '假包/旧包在期望工作树校验下必须失败\n' + out)
      assert.match(run.stdout || '', /@wenaixi\/dsh-superpower@0\.0\.1-fake/, '必须打印实际解析到的包名与版本')
      assert.match(run.stdout || '', /VERIFY_EXPECTED_PLUGIN_ROOT/, '必须明确提示不是期望工作树包')
      assert.match(
        run.stdout || '',
        /PASS  预检 resolveConfig\/volatile 解包后的 effective\.language 与 patch 一致/,
        '预检必须对账 resolveConfig/volatile 解包后的有效 language，而不是只回抄 raw.language',
      )
      assert.match(out, /FAILURES/, '失败要可见')
      assert.ok(!readFileSync(trace, 'utf8').includes('goto'), '包来源不符必须在页面操作前拒绝')
      assert.ok(existsSync(marker), '失败路径也必须关闭浏览器')
      assert.ok(!existsSync(join(fixture.profile, 'probe-loop.mjs')), '失败路径必须删除探针文件')
      const received = JSON.parse(readFileSync(fixture.modelMarker, 'utf8'))
      assert.equal(received.language, 'en', '探针必须把 patch 的 language 传入插件配置')
      assert.ok(received.keys.includes('language'), 'resolveConfig 输入必须含 language')
      assertNoLeak(out, ['SECRET123', 'fake-b01-token-canary'])
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })

test('YAML 结构断言：注释/假布尔诱饵与空字典语义按结构判定',
  { skip: PYTHON_SKIP }, () => {
    const code = [
      'import verify_common as vc',
      'decoy = "- id: other\\n  config: {}\\n- id: superpowers\\n  config:\\n    # language: en\\n    disabled: {brainstorming: false}\\n"',
      'old_substring_looks_green = ("language" in decoy and "en" in decoy)',
      'assert old_substring_looks_green, "旧子串检查会把诱饵当通过"',
      'cfg = vc.load_superpowers_config(decoy)',
      'assert cfg.get("language") is None',
      'assert cfg["disabled"].get("brainstorming") is False',
      'empty = "- id: superpowers\\n  config:\\n    disabled: { }\\n"',
      'cfg2 = vc.load_superpowers_config(empty)',
      'assert not cfg2.get("disabled"), "语义为空的 disabled 必须判为空"',
      'assert "disabled: {}" not in empty, "旧子串断言反而会假失败"',
      'print("OK")',
    ].join('\n')
    const run = runPython(code)
    assert.equal(run.status, 0, (run.stdout || '') + (run.stderr || ''))
    assert.match(run.stdout, /OK/)
  })

test('可失败反例：把收尾摘要替换为整份 patch 输出的变异体必须被脱敏断言抓红',
  { skip: PYTHON_SKIP }, () => {
    const tmp = mkdtempSync(join(tmpdir(), 'sp-browser-mutation-'))
    try {
      const fixture = makeRichFixture(tmp, { hostLang: 'zh' })
      const originalScript = join(root, 'scripts/browser/verify-switch-ui.py')
      const original = spawnSync(PYTHON, [
        originalScript, 'http://127.0.0.1:3199', fixture.outDir, fixture.patch, fixture.expectedFile,
      ], { encoding: 'utf8', env: fixture.baseEnv, timeout: 120000 })
      assert.equal(original.status, 0, (original.stdout || '') + (original.stderr || ''))
      const originalOut = (original.stdout || '') + (original.stderr || '')
      assertNoLeak(originalOut, ['SECRET123', 'fake-b01-token-canary', 'other-plugin'])

      // 变异体：保留令牌/静态契约等所有原行，仅把脱敏摘要替换为整份 patch 打印。
      const mutRoot = join(tmp, 'mut')
      const mutBrowser = join(mutRoot, 'scripts', 'browser')
      mkdirSync(mutBrowser, { recursive: true })
      writeFileSync(join(mutRoot, 'package.json'), JSON.stringify({ version: pkgVersion }))
      writeFileSync(join(mutBrowser, 'verify_common.py'), readFileSync(join(browserDir, 'verify_common.py'), 'utf8'))
      const source = readFileSync(originalScript, 'utf8')
      const targetLine = 'print(patch_summary(read_patch()), flush=True)'
      assert.ok(source.includes(targetLine), '变异锚点行必须存在')
      writeFileSync(join(mutBrowser, 'verify-switch-ui.py'), source.replace(targetLine, 'print(read_patch(), flush=True)'))
      writeFileSync(fixture.patch, [
        '- id: other-plugin',
        '  config:',
        '    apiKey: SECRET123',
        '- id: superpowers',
        '  config:',
        '    disabled: {}',
        '',
      ].join('\n'))
      const mutated = spawnSync(PYTHON, [
        join(mutBrowser, 'verify-switch-ui.py'), 'http://127.0.0.1:3199', fixture.outDir, fixture.patch, fixture.expectedFile,
      ], { encoding: 'utf8', env: fixture.baseEnv, timeout: 120000 })
      const mutatedOut = (mutated.stdout || '') + (mutated.stderr || '')
      let caught = false
      try {
        assertNoLeak(mutatedOut, ['SECRET123', 'other-plugin'])
      } catch {
        caught = true
      }
      assert.equal(caught, true, '变异体泄漏其它插件密钥时必须被同一脱敏断言抓红\n' + mutatedOut)
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })
