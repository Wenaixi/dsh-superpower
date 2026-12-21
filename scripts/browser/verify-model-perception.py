"""四阶段闭环（手动辅助工具，非发布门禁）：UI 写入 -> YAML 重放 -> UI 回读。

覆盖范围（诚实边界）：
- 仅覆盖无继承层（base）的简单隔离 profile，仅覆盖 disabled 开关的写入与收尾；
- 模型侧证据由独立子 Node 进程读取 cordis.patch.yml 后重放给真实 SkillRegistry，
  再读取真实插件构建产物；不经过真实运行实例的 settings / ConfigForm / Loader / 热重载；
- 不覆盖 language 切换界面、修复按钮、继承层配置；language 只做“从 patch 传入插件并
  输出对账”，用于发现探针丢失字段的问题；
- 需要显式 DSH_VERIFY_ISOLATED=1 的一次性隔离实例；输出不含令牌、环境变量或其它插件配置。

阶段一至阶段四依次执行，阶段四收尾归零。headless 子命令在本 profile 不可用
（web app 只收 0 个位置参数），skills/list 又要求已打开的会话，故模型侧证据取自宿主真实
SkillRegistry；探针输出解析到的包名/版本/真实路径，便于确认验证对象不是旧安装包。
"""
import io
import json
import os
import subprocess
import sys
from pathlib import Path

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

ARGV = sys.argv[1:]
TOKEN = os.environ.get('DSH_WEB_TOKEN', '')
if not TOKEN:
    print('用法: DSH_WEB_TOKEN=<token> DSH_VERIFY_ISOLATED=1 python scripts/browser/verify-model-perception.py '
          '<url> <profile 目录> <cordis.patch.yml> <输出目录> [--chrome <浏览器可执行文件>]', file=sys.stderr)
    print('令牌从 DSH Web 启动日志读取，只经环境变量传入，'
          '避免出现在进程命令行、浏览器历史与访问日志里。', file=sys.stderr)
    sys.exit(2)

# 浏览器可执行文件：--chrome 优先，其次环境变量 CHROME_PATH；
# 都不给时不传 executable_path，直接用 Playwright 自带的 chromium。
CHROME = os.environ.get('CHROME_PATH', '')
if '--chrome' in ARGV:
    at = ARGV.index('--chrome')
    if at + 1 >= len(ARGV):
        print('--chrome 缺少可执行文件路径', file=sys.stderr)
        sys.exit(2)
    CHROME = ARGV[at + 1]
    del ARGV[at:at + 2]
if len(ARGV) < 4:
    print('参数不足：需要 <url> <profile 目录> <cordis.patch.yml> <输出目录>', file=sys.stderr)
    sys.exit(2)
URL = ARGV[0]
PROFILE_DIR, PATCH, OUT = ARGV[1], ARGV[2], ARGV[3]

from verify_common import (
    VerifyFailure,
    VerifyGuardError,
    assert_isolated_target,
    child_env,
    click_button_when_idle,
    click_switch_when_idle,
    load_superpowers_config,
    wait_stable,
    wait_switches_idle,
    wait_until,
)

try:
    assert_isolated_target(URL, {'profile': PROFILE_DIR, 'patch': PATCH, 'out': OUT}, env=os.environ)
except VerifyGuardError as err:
    print('隔离守卫拒绝执行: ' + str(err), file=sys.stderr)
    sys.exit(2)

from playwright.sync_api import sync_playwright

CLICK = '(el) => el.click()'
ROW = 'li[class*="spSwItem"]'
SWITCH = ROW + ' [role="switch"]'
IDLE_EXPR = (
    '() => Array.from(document.querySelectorAll(' + json.dumps(SWITCH) + '))'
    '.every((el) => el.getAttribute("aria-disabled") !== "true" && el.disabled !== true)'
)

UI = {
    'zh': {
        'plugins': '插件',
        'card': 'Superpowers 技能套件',
        'title': '技能开关',
        'resetAll': '恢复默认',
    },
    'en': {
        'plugins': 'Plugins',
        'card': 'Superpowers Skill Suite',
        'title': 'Skill switches',
        'resetAll': 'Restore defaults',
    },
}

PROBE_SRC = """
import { readFileSync, realpathSync } from 'node:fs'
import { dirname } from 'node:path'
import { createRequire } from 'node:module'
import { parse } from 'yaml'
import { Context, resolveConfig } from '@deepseek-ai/cordis'
import { SkillRegistry } from '@deepseek-ai/dsh-skill'
import * as sp from '@wenaixi/dsh-superpower'

const requireFromHere = createRequire(import.meta.url)
const pkgPath = requireFromHere.resolve('@wenaixi/dsh-superpower/package.json')
const pkgJson = JSON.parse(readFileSync(pkgPath, 'utf8'))
const pkgRoot = dirname(realpathSync(pkgPath))
let entryPath = ''
try { entryPath = realpathSync(requireFromHere.resolve('@wenaixi/dsh-superpower')) } catch { entryPath = '' }

const tree = parse(readFileSync(process.argv[2], 'utf8')) || []
const entry = tree.find((e) => e && e.id === 'superpowers')
const raw = (entry && entry.config) || {}
const ctx = new Context()
await ctx.plugin(SkillRegistry)
const input = {
  providerName: 'superpowers',
  disabled: raw.disabled ?? {},
  ...(raw.language !== undefined ? { language: raw.language } : {}),
}
const cfg = resolveConfig(sp.default, input)
const readResolved = (value) => (value && typeof value.get === 'function' ? value.get() : value)
const effective = {
  language: readResolved(cfg.language),
  disabled: readResolved(cfg.disabled) ?? {},
}
await ctx.plugin({ name: sp.default.name, inject: sp.default.inject, apply: sp.default.apply }, cfg)
const snap = await ctx.skills.snapshot()
console.log(JSON.stringify({
  pkg: { name: pkgJson.name, version: pkgJson.version, root: pkgRoot, entry: entryPath },
  effective,
  stored: {
    disabled: raw.disabled ?? {},
    ...(raw.language !== undefined ? { language: raw.language } : {}),
  },
  catalog: snap.skills.map((s) => ({
    name: s.name,
    model: s.invocation.modelInvocable,
    user: s.invocation.userInvocable,
  })),
}))
"""

failures = []


def ok(label, cond, detail=''):
    if not cond:
        failures.append(label)
    print(('PASS  ' if cond else 'FAIL  ') + label + (('  ' + detail) if detail else ''), flush=True)


PROBE = """
() => {
  const rows = [];
  for (const li of document.querySelectorAll('li[class*="spSwItem"]')) {
    const sw = li.querySelectorAll('[role="switch"]');
    if (sw.length !== 1) continue;
    rows.push({
      name: (li.querySelector('[class*="spSwName"]') || {}).innerText || '',
      on: sw[0].getAttribute('aria-checked') === 'true',
    });
  }
  return rows;
}
"""

probe_name = 'probe-loop.mjs'
probe_file = os.path.join(PROFILE_DIR, probe_name)


def read_patch():
    try:
        return Path(PATCH).read_text(encoding='utf-8')
    except OSError:
        return ''


def host_view():
    proc = subprocess.run(['node', probe_name, PATCH], cwd=PROFILE_DIR, env=child_env(),
                          capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=300)
    if proc.returncode != 0:
        print('host probe failed (exit=%d)' % proc.returncode, file=sys.stderr)
        print(proc.stderr[-800:], file=sys.stderr)
        raise VerifyFailure('host probe 执行失败')
    lines = [line for line in proc.stdout.strip().splitlines() if line.strip()]
    if not lines:
        raise VerifyFailure('host probe 没有输出')
    try:
        return json.loads(lines[-1])
    except json.JSONDecodeError:
        raise VerifyFailure('host probe 输出不是合法 JSON') from None


def dump_host(view, title):
    print('--- %s ---' % title, flush=True)
    stored = view.get('stored') or {}
    shown = {
        'disabled': stored.get('disabled', {}),
        'language': stored.get('language'),
    }
    print('    落盘配置摘要 = ' + json.dumps(shown, ensure_ascii=False, sort_keys=True), flush=True)
    effective = view.get('effective') or {}
    resolved = {
        'disabled': effective.get('disabled', {}),
        'language': effective.get('language'),
    }
    print('    有效配置摘要 = ' + json.dumps(resolved, ensure_ascii=False, sort_keys=True), flush=True)
    for c in view['catalog']:
        flag = '' if (c['model'] and c['user']) else '   <- 被开关屏蔽'
        print('    %-30s model=%-5s user=%-5s%s' % (c['name'], str(c['model']), str(c['user']), flag), flush=True)


def check_package_origin(view):
    pkg = view.get('pkg')
    if not isinstance(pkg, dict) or not pkg.get('name') or not pkg.get('version'):
        raise VerifyFailure('探针输出缺少解析到的包名/版本/路径')
    print('=== 验证对象 ===', flush=True)
    print('%s@%s' % (pkg['name'], pkg['version']), flush=True)
    print('入口: %s' % pkg.get('entry', ''), flush=True)
    print('包根: %s' % pkg.get('root', ''), flush=True)
    expected_root = os.environ.get('VERIFY_EXPECTED_PLUGIN_ROOT', '')
    if expected_root:
        same = os.path.normcase(os.path.realpath(str(pkg.get('root', '')))) == os.path.normcase(os.path.realpath(expected_root))
        ok('探针解析到的包来自 VERIFY_EXPECTED_PLUGIN_ROOT', same, '实际 %s' % pkg.get('root', ''))
        if not same:
            raise VerifyFailure('验证的是 profile 安装包或旧构建，不是 VERIFY_EXPECTED_PLUGIN_ROOT 指定的工作树')
    else:
        print('提示: 未设置 VERIFY_EXPECTED_PLUGIN_ROOT；请确认上面的包根/入口属于当前工作树。', flush=True)


def assert_language_roundtrip(view, label):
    expected_lang = load_superpowers_config(read_patch()).get('language')
    stored = view.get('stored') or {}
    effective = view.get('effective') or {}
    ok(label + ' stored.language 与 patch 一致', stored.get('language') == expected_lang,
       'patch=%r stored=%r' % (expected_lang, stored.get('language')))
    ok(label + ' resolveConfig/volatile 解包后的 effective.language 与 patch 一致',
       effective.get('language') == expected_lang,
       'patch=%r effective=%r' % (expected_lang, effective.get('language')))


def agree(ui_rows, host_catalog, label):
    """UI 显示必须与宿主目录逐行一致。"""
    host = {c['name']: c for c in host_catalog}
    mismatch = [r['name'] for r in ui_rows
                if r['name'] not in host
                or r['on'] != host[r['name']]['model']
                or r['on'] != host[r['name']]['user']]
    ok(label, not mismatch, '不一致: ' + ','.join(mismatch) if mismatch else '15/15 行一致')


def main(pw):
    browser = None
    try:
        with open(probe_file, 'w', encoding='utf-8') as fh:
            fh.write(PROBE_SRC)

        launch_options = {'args': ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu']}
        if CHROME:
            launch_options['executable_path'] = CHROME
        browser = pw.chromium.launch(**launch_options)
        ctx = browser.new_context(viewport={'width': 1600, 'height': 1300})
        page = ctx.new_page()
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))

        # 页面操作前先确认探针可用、包来源可见且 language 已传入插件配置；
        # 失败由 finally 关闭浏览器并删除探针。
        preflight = host_view()
        assert_language_roundtrip(preflight, '预检')
        check_package_origin(preflight)

        def ui():
            return page.evaluate(PROBE)

        def body_text():
            return page.inner_text('body')

        def settle(label, pred, limit_ms=30000):
            def combined(rows):
                if not pred(rows):
                    return False
                return bool(page.evaluate(IDLE_EXPR))

            return wait_stable(label, ui, combined, limit_ms=limit_ms, interval_ms=300)

        def click_batch(key):
            click_button_when_idle(page, '[class*="spSwBar"]', SWITCH, labels[key], limit_ms=30000, interval_ms=200)

        try:
            page.goto('%s/?token=%s' % (URL, TOKEN), wait_until='commit', timeout=30000)
        except Exception as err:
            raise SystemExit('打开 %s 失败（%s）' % (URL, type(err).__name__))
        wait_until(
            '等待页面加载完成',
            lambda: page.evaluate('() => document.readyState'),
            lambda state: state == 'complete',
            limit_ms=30000,
            interval_ms=200,
        )
        page.evaluate("() => history.replaceState({}, '', location.pathname)")
        if TOKEN in page.url:
            raise SystemExit('页面 URL 仍含令牌，终止以免泄漏到截图或日志')

        initial_body = body_text()
        if '插件' in initial_body or '技能开关' in initial_body:
            ui_lang = 'zh'
        elif 'Plugins' in initial_body or 'Skill switches' in initial_body:
            ui_lang = 'en'
        else:
            ui_lang = 'zh'
        labels = UI[ui_lang]
        print('检测到宿主界面语言: ' + ui_lang, flush=True)

        dlg = page.query_selector('[role=dialog]')
        if dlg and dlg.query_selector('button'):
            dlg.query_selector('button').evaluate(CLICK)
            wait_until(
                '等待预览版说明弹层关闭',
                lambda: page.query_selector('[role=dialog]'),
                lambda el: el is None,
                limit_ms=15000,
                interval_ms=200,
            )

        page.get_by_label(labels['plugins'], exact=True).first.evaluate(CLICK)
        card = page.get_by_text(labels['card'], exact=True).first
        wait_until('等待插件卡片出现', lambda: card.is_visible(), lambda visible: visible, limit_ms=20000, interval_ms=200)
        card.evaluate(CLICK)
        wait_until(
            '等待技能面板渲染',
            lambda: page.query_selector(ROW),
            lambda el: el is not None,
            limit_ms=20000,
            interval_ms=200,
        )

        # 阶段一：归零
        print('=== 阶段一：恢复默认 ===', flush=True)
        click_batch('resetAll')
        rows = settle('阶段一恢复默认', lambda r: all(x['on'] for x in r))
        wait_switches_idle(page, SWITCH, limit_ms=30000, interval_ms=200)
        v1 = host_view()
        dump_host(v1, '阶段一宿主目录')
        assert_language_roundtrip(v1, '阶段一')
        ok('阶段一落盘配置为空', v1['stored']['disabled'] == {})
        ok('阶段一 15 个技能两侧全开',
           all(c['model'] and c['user'] for c in v1['catalog']) and len(v1['catalog']) == 15)
        agree(rows, v1['catalog'], '阶段一 UI 与宿主一致')

        # 阶段二：关两个技能
        print('=== 阶段二：UI 关两个技能 ===', flush=True)
        for skill in ('brainstorming', 'writing-plans'):
            click_switch_when_idle(page, ROW, skill, limit_ms=30000, interval_ms=200)
        rows = settle('阶段二关两个技能', lambda r: not next(x for x in r if x['name'] == 'brainstorming')['on']
                      and not next(x for x in r if x['name'] == 'writing-plans')['on'])
        wait_switches_idle(page, SWITCH, limit_ms=30000, interval_ms=200)
        v2 = host_view()
        dump_host(v2, '阶段二宿主目录')
        assert_language_roundtrip(v2, '阶段二')
        host = {c['name']: c for c in v2['catalog']}
        ok('阶段二落盘记下两个技能',
           v2['stored']['disabled'].get('brainstorming') is True
           and v2['stored']['disabled'].get('writing-plans') is True)
        stage2_cfg = load_superpowers_config(read_patch())
        ok('阶段二旧的两张分侧表已被清空',
           'modelDisabled' not in stage2_cfg and 'userDisabled' not in stage2_cfg)
        for skill in ('brainstorming', 'writing-plans'):
            ok('阶段二 %s 两侧均关闭' % skill,
               host[skill]['model'] is False and host[skill]['user'] is False)
        ok('阶段二其余 13 个不受影响',
           all(c['model'] and c['user'] for c in v2['catalog']
               if c['name'] not in ('brainstorming', 'writing-plans')))
        ok('阶段二技能总数仍 15', len(v2['catalog']) == 15)
        agree(rows, v2['catalog'], '阶段二 UI 与宿主一致')
        page.screenshot(path='%s/12-off.png' % OUT, full_page=True)

        # 阶段三：换一个技能，验证只影响被点名的那个
        print('=== 阶段三：UI 只关 dispatching-parallel-agents ===', flush=True)
        click_batch('resetAll')
        settle('阶段三恢复默认', lambda r: all(x['on'] for x in r))
        click_switch_when_idle(page, ROW, 'dispatching-parallel-agents', limit_ms=30000, interval_ms=200)
        rows = settle('阶段三只关一个技能',
                      lambda r: not next(x for x in r if x['name'] == 'dispatching-parallel-agents')['on'])
        wait_switches_idle(page, SWITCH, limit_ms=30000, interval_ms=200)
        v3 = host_view()
        dump_host(v3, '阶段三宿主目录')
        assert_language_roundtrip(v3, '阶段三')
        host = {c['name']: c for c in v3['catalog']}
        ok('阶段三落盘只记下该技能',
           v3['stored']['disabled'].get('dispatching-parallel-agents') is True
           and len(v3['stored']['disabled']) == 1)
        ok('阶段三该技能两侧均关闭',
           host['dispatching-parallel-agents']['model'] is False
           and host['dispatching-parallel-agents']['user'] is False)
        ok('阶段三其余 14 个两侧全开',
           all(c['model'] and c['user'] for c in v3['catalog']
               if c['name'] != 'dispatching-parallel-agents'))
        agree(rows, v3['catalog'], '阶段三 UI 与宿主一致')
        page.screenshot(path='%s/13-one-off.png' % OUT, full_page=True)

        # 阶段四：收尾
        print('=== 阶段四：恢复默认收尾 ===', flush=True)
        click_batch('resetAll')
        rows = settle('阶段四恢复默认', lambda r: all(x['on'] for x in r))
        wait_switches_idle(page, SWITCH, limit_ms=30000, interval_ms=200)
        v4 = host_view()
        dump_host(v4, '阶段四宿主目录')
        assert_language_roundtrip(v4, '阶段四')
        ok('阶段四落盘归零', v4['stored']['disabled'] == {})
        ok('阶段四两侧恢复全开', all(c['model'] and c['user'] for c in v4['catalog']))
        agree(rows, v4['catalog'], '阶段四 UI 与宿主一致')
        ok('页面无 JS 运行时错误', len(errors) == 0, '; '.join(errors[:3]))
    finally:
        try:
            os.remove(probe_file)
        except OSError:
            pass
        if browser is not None:
            browser.close()


try:
    with sync_playwright() as pw:
        main(pw)
except VerifyFailure as err:
    failures.append(str(err))
    print('FAIL  ' + str(err), flush=True)
except SystemExit:
    raise
except Exception as err:
    # 异常只输出类型名，避免泄漏可能含敏感信息的原始消息或 URL
    print('ERROR 脚本异常: ' + type(err).__name__, file=sys.stderr, flush=True)
    failures.append(type(err).__name__)

print()
print('FAILURES: ' + (', '.join(failures) if failures else 'none'))
sys.exit(1 if failures else 0)
