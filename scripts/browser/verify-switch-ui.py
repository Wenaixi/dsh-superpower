"""浏览器端端到端验证：真实点击技能开关并回读落盘配置。

覆盖：
1. 插件卡片详情页渲染 15 行、每行一个开关、元信息与三个批量按钮；
2. 单技能开关拨动后回读 cordis.patch.yml，按 YAML 结构确认 disabled 字段；
3. 全部开启 / 全部关闭 / 恢复默认 三个批量按钮各回到预期状态；
4. 搜索过滤与空态提示；
5. 中英宿主下的稳定定位与语言提示断言。

手动验收工具（不是发布门禁）：必须先显式设置 DSH_VERIFY_ISOLATED=1，
只允许回环且显式非 3080 端口与绝对路径；输出只包含本插件的脱敏摘要，
不打印整份 cordis.patch.yml、其它插件条目或令牌。
"""
import io
import json
import os
import sys
from pathlib import Path

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

ARGV = sys.argv[1:]
TOKEN = os.environ.get('DSH_WEB_TOKEN', '')
if not TOKEN:
    print('用法: DSH_WEB_TOKEN=<token> DSH_VERIFY_ISOLATED=1 python scripts/browser/verify-switch-ui.py '
          '<url> <输出目录> <cordis.patch.yml> <expected.json> [--chrome <浏览器可执行文件>]', file=sys.stderr)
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
    print('参数不足：需要 <url> <输出目录> <cordis.patch.yml> <expected.json>', file=sys.stderr)
    sys.exit(2)
URL, OUT, PATCH, EXPECTED_FILE = ARGV[0], ARGV[1], ARGV[2], ARGV[3]

from verify_common import (
    VerifyFailure,
    VerifyGuardError,
    assert_isolated_target,
    click_button_when_idle,
    click_switch_when_idle,
    ensure_enabled,
    load_superpowers_config,
    patch_summary,
    wait_patch,
    wait_stable,
    wait_switches_idle,
    wait_until,
)

try:
    assert_isolated_target(URL, {'out': OUT, 'patch': PATCH, 'expected': EXPECTED_FILE}, env=os.environ)
except VerifyGuardError as err:
    print('隔离守卫拒绝执行: ' + str(err), file=sys.stderr)
    sys.exit(2)

from playwright.sync_api import sync_playwright

REPO_ROOT = Path(__file__).resolve().parents[2]
EXPECTED_ROWS = json.loads(Path(EXPECTED_FILE).read_text(encoding='utf-8'))
PKG_VERSION = json.loads((REPO_ROOT / 'package.json').read_text(encoding='utf-8'))['version']

# 面板其余 UI 跟随宿主界面语言；技能描述由技能语言决定（默认跟随宿主，英文兜底）。
UI = {
    'zh': {
        'plugins': '插件',
        'card': 'Superpowers 技能套件',
        'title': '技能开关',
        'enableAll': '全部开启',
        'disableAll': '全部关闭',
        'resetAll': '恢复默认',
        'search': '按名称或描述过滤技能',
        'empty': '没有匹配的技能',
        'unset': '跟随宿主界面语言',
        'note': '仅切换技能描述',
        'locked': '锁定',
        'desc_zh': 'Superpower Skill：',
        'desc_en': 'Superpower Skill:',
    },
    'en': {
        'plugins': 'Plugins',
        'card': 'Superpowers Skill Suite',
        'title': 'Skill switches',
        'enableAll': 'Enable all',
        'disableAll': 'Disable all',
        'resetAll': 'Restore defaults',
        'search': 'Filter skills by name or description',
        'empty': 'No matching skill',
        'unset': 'follows the Host UI language',
        'note': 'Switches only skill descriptions',
        'locked': 'pinned',
        'desc_zh': 'Superpower Skill：',
        'desc_en': 'Superpower Skill:',
    },
}

failures = []


def ok(label, cond, detail=''):
    if not cond:
        failures.append(label)
    print(('PASS  ' if cond else 'FAIL  ') + label + (('  ' + detail) if detail else ''), flush=True)


CLICK = '(el) => el.click()'
ROW = 'li[class*="spSwItem"]'
SWITCH = ROW + ' [role="switch"]'
IDLE_EXPR = (
    '() => Array.from(document.querySelectorAll(' + json.dumps(SWITCH) + '))'
    '.every((el) => el.getAttribute("aria-disabled") !== "true" && el.disabled !== true)'
)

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


def read_patch():
    try:
        return Path(PATCH).read_text(encoding='utf-8')
    except OSError:
        return ''


def main(pw):
    browser = None
    try:
        launch_options = {'args': ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu']}
        if CHROME:
            launch_options['executable_path'] = CHROME
        browser = pw.chromium.launch(**launch_options)
        ctx = browser.new_context(viewport={'width': 1600, 'height': 1300})
        page = ctx.new_page()
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))

        def probe():
            return page.evaluate(PROBE)

        def body_text():
            return page.inner_text('body')

        def patch_cfg():
            return load_superpowers_config(read_patch())

        def wait_cfg(label, predicate, limit_ms=30000):
            return wait_patch(label, read_patch, predicate, limit_ms=limit_ms, interval_ms=200)

        def settle(label, predicate, limit_ms=30000):
            def combined(rows):
                if not predicate(rows):
                    return False
                return bool(page.evaluate(IDLE_EXPR))

            return wait_stable(label, probe, combined, limit_ms=limit_ms, interval_ms=300)

        def click_batch(key):
            click_button_when_idle(page, '[class*="spSwBar"]', SWITCH, labels[key], limit_ms=30000, interval_ms=200)

        def wait_desc(label, expected_prefix, limit_ms=30000):
            wait_until(
                label,
                lambda: page.inner_text('[class*="spSwDesc"]'),
                lambda text: expected_prefix in text,
                limit_ms=limit_ms,
                interval_ms=200,
            )
            return page.inner_text('[class*="spSwDesc"]')

        def click_lang(lang_id):
            wait_switches_idle(page, SWITCH, limit_ms=30000, interval_ms=200)
            el = page.query_selector('#spSwLang-%s' % lang_id)
            ensure_enabled(el, '语言选项 %s' % lang_id)
            el.evaluate(CLICK)

        def active_tab():
            for tab in page.query_selector_all('[class*="spSwLangBar"] [role="tab"]'):
                if tab.get_attribute('aria-selected') == 'true':
                    tab_id = tab.get_attribute('id') or ''
                    return tab_id.rsplit('-', 1)[-1]
            raise VerifyFailure('找不到选中的语言 tab')

        # 令牌只服务于首个页面请求：宿主校验后立即 303 到干净地址并用 Set-Cookie
        # 建立浏览器会话，后续 RPC 只认 Cookie。页面就绪后再把 URL 里的 token 抹一次。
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

        dlg = page.query_selector('[role="dialog"]')
        if dlg and dlg.query_selector('button'):
            dlg.query_selector('button').evaluate(CLICK)
            wait_until(
                '等待预览版说明弹层关闭',
                lambda: page.query_selector('[role="dialog"]'),
                lambda el: el is None,
                limit_ms=15000,
                interval_ms=200,
            )
            ok('预览版说明弹层已关闭', page.query_selector('[role="dialog"]') is None)

        page.get_by_label(labels['plugins'], exact=True).first.evaluate(CLICK)
        card = page.get_by_text(labels['card'], exact=True).first
        wait_until('等待插件卡片出现', lambda: card.is_visible(), lambda visible: visible, limit_ms=20000, interval_ms=200)
        page.screenshot(path='%s/02-plugins.png' % OUT)

        ok('本包卡片出现在插件页', card.is_visible())
        card.evaluate(CLICK)
        wait_until(
            '等待技能面板渲染',
            lambda: page.query_selector(ROW),
            lambda el: el is not None,
            limit_ms=20000,
            interval_ms=200,
        )
        page.screenshot(path='%s/03-detail.png' % OUT, full_page=True)

        body = body_text()
        rows = probe()
        ok('面板渲染 15 行技能', len(rows) == 15, '实际 %d' % len(rows))
        ok('技能名与 skills/ 目录逐字一致', [r['name'] for r in rows] == EXPECTED_ROWS)
        ok('面板开关总数 15（每行一个）',
           page.evaluate('() => document.querySelectorAll(' + json.dumps(SWITCH) + ').length') == 15)
        ok('详情页标题显示版本号', ('v%s' % PKG_VERSION) in body or PKG_VERSION in body)
        ok('面板标题为当前宿主语言的技能开关', labels['title'] in body)
        ok('元信息栏已移除', page.query_selector('[class*="spSwMeta"]') is None)
        ok('三个批量按钮齐全', all(labels[key] in body for key in ('enableAll', 'disableAll', 'resetAll')))
        page.screenshot(path='%s/04-panel.png' % OUT, full_page=True)

        all_on = lambda items: all(r['on'] for r in items)

        # 基线归零
        click_batch('resetAll')
        base = settle('恢复默认到基线', all_on)
        ok('基线状态全部开启', all_on(base),
           'on=%d/%d' % (sum(1 for r in base if r['on']), len(base)))
        wait_cfg('恢复默认落盘', lambda c: not c.get('disabled'))

        # 单技能开关
        ok('定位到 brainstorming 行',
           page.query_selector('%s:has-text("brainstorming")' % ROW) is not None)
        click_switch_when_idle(page, ROW, 'brainstorming', limit_ms=30000, interval_ms=200)
        after = settle('单个开关', lambda r: not next(x for x in r if x['name'] == 'brainstorming')['on'])
        bb = next(x for x in after if x['name'] == 'brainstorming')
        ok('单个开关关闭后为关态', not bb['on'], str(bb))
        ok('面板无报错提示', not page.evaluate(
            '() => document.querySelectorAll(' + json.dumps('[class*="spSwErr"]') + ').length'))
        page.screenshot(path='%s/05-toggle.png' % OUT, full_page=True)
        single_cfg = wait_cfg(
            '等待单个关闭结构化落盘',
            lambda c: isinstance(c.get('disabled'), dict)
            and c['disabled'].get('brainstorming') is True
            and sum(1 for value in c['disabled'].values() if value is True) == 1,
        )
        ok('配置已落盘 disabled.brainstorming（结构化）',
           isinstance(single_cfg.get('disabled'), dict)
           and single_cfg['disabled'].get('brainstorming') is True,
           patch_summary(read_patch()))

        # 恢复默认
        click_batch('resetAll')
        after = settle('恢复默认', all_on)
        ok('恢复默认后全部回到开启', all_on(after),
           'on=%d/%d' % (sum(1 for r in after if r['on']), len(after)))
        page.screenshot(path='%s/06-restored.png' % OUT, full_page=True)
        wait_cfg('恢复默认后禁言表为空', lambda c: not c.get('disabled'))

        # 全部关闭
        click_batch('disableAll')
        after = settle('全部关闭', lambda r: all(not x['on'] for x in r))
        ok('全部关闭后全关', all(not r['on'] for r in after),
           '%d/%d' % (sum(1 for r in after if not r['on']), len(after)))
        page.screenshot(path='%s/07-all-off.png' % OUT, full_page=True)
        wait_cfg(
            '全部关闭结构化落盘',
            lambda c: isinstance(c.get('disabled'), dict)
            and all(c['disabled'].get(name) is True for name in EXPECTED_ROWS),
        )

        # 全部开启
        click_batch('enableAll')
        after = settle('全部开启', all_on)
        ok('全部开启后全开', all_on(after),
           'on=%d/%d' % (sum(1 for r in after if r['on']), len(after)))
        page.screenshot(path='%s/08-all-on.png' % OUT, full_page=True)
        wait_cfg(
            '全部开启后无禁用项',
            lambda c: not c.get('disabled')
            or (isinstance(c.get('disabled'), dict) and not any(v is True for v in c['disabled'].values())),
        )

        # 语言切换：面板顶部三段选择器（中文 / English / 跟随宿主（自动））
        lang_bar = '[class*="spSwLangBar"]'
        desc_sel = '[class*="spSwDesc"]'
        ok('顶部语言切换栏存在', page.query_selector(lang_bar) is not None)
        tabs = page.query_selector_all(lang_bar + ' [role="tab"]')
        ok('语言选择器为三段选项', len(tabs) == 3, '实际选项数: %d' % len(tabs))
        row_tabs = '[class*="spSwItem"] [role="tab"]'
        ok('每行不再有语言切换选项', page.evaluate('() => document.querySelectorAll(' + json.dumps(row_tabs) + ').length') == 0)
        expected_desc = labels['desc_zh'] if ui_lang == 'zh' else labels['desc_en']

        # 若上次运行残留 language 字段，先归零到跟随宿主（自动）
        if patch_cfg().get('language') is not None:
            click_lang('auto')
            wait_cfg('归零到跟随宿主', lambda c: c.get('language') is None)
            wait_desc('等待描述回到宿主默认语言', expected_desc)

        # 提示必须按 tabpanel 作用域取：部署默认提示也用 spSwLangNote 类，
        # 全局取第一个会在继承层有语言时错误命中它，断言随之假失败。
        note_sel = '#spSwLang-%s-panel [class*="spSwLangNote"]'
        current = active_tab()
        deploy_note = page.query_selector('[data-note="deploy-default"]')
        note_el = page.query_selector(note_sel % current)
        note_text = note_el.inner_text() if note_el is not None else ''
        if current != 'auto':
            ok('显式配置态显示仅切换描述提示', labels['note'] in note_text, note_text[:60])
        elif deploy_note is not None:
            ok('继承层有语言时自动段说明锁定原因', labels['locked'] in note_text, note_text[:60])
        else:
            ok('未配置态说明跟随宿主并以英文兜底', labels['unset'] in note_text, note_text[:60])
        ok('无语言切换失败报错', page.query_selector('[class*="spSwLangFailure"]') is None)

        # 1. 切换到 English
        click_lang('en')
        wait_cfg('显式英文写入 cordis.patch.yml（结构化）', lambda c: c.get('language') == 'en')
        wait_desc('语言切为英文后描述为英文', labels['desc_en'])
        ok('语言切换后描述为英文前缀', labels['desc_en'] in page.inner_text(desc_sel), page.inner_text(desc_sel)[:60])
        wait_until(
            '等待英文提示渲染',
            lambda: page.query_selector(note_sel % 'en'),
            lambda el: el is not None and labels['note'] in el.inner_text(),
            limit_ms=10000,
            interval_ms=200,
        )
        ok('显式配置态显示仅切换描述提示（en）', labels['note'] in page.query_selector(note_sel % 'en').inner_text())

        # 2. 切换回 跟随宿主（自动）
        click_lang('auto')
        wait_cfg('跟随宿主后从 cordis.patch.yml 移除 language 字段（结构化）', lambda c: c.get('language') is None)
        wait_desc('切回跟随宿主后描述回到宿主默认语言', expected_desc)
        ok('切回跟随宿主后描述回到宿主默认语言', expected_desc in page.inner_text(desc_sel), page.inner_text(desc_sel)[:60])

        # 3. 显式切换到 中文
        click_lang('zh')
        wait_cfg('显式中文写入 cordis.patch.yml（结构化）', lambda c: c.get('language') == 'zh')
        wait_desc('显式切中文后描述为中文', labels['desc_zh'])
        ok('显式切中文后描述为中文', labels['desc_zh'] in page.inner_text(desc_sel), page.inner_text(desc_sel)[:60])

        # 4. 收尾归零至 跟随宿主（自动）
        click_lang('auto')
        wait_cfg('收尾移除 language 字段（结构化）', lambda c: c.get('language') is None)
        wait_desc('收尾归零至跟随宿主', expected_desc)
        ok('收尾归零至跟随宿主', expected_desc in page.inner_text(desc_sel), page.inner_text(desc_sel)[:60])

        # 搜索
        box = page.query_selector('[class*="spSwSearch"] input')
        if box is None:
            raise VerifyFailure('找不到搜索输入框')
        box.fill('debug')
        wait_until(
            '搜索过滤生效',
            probe,
            lambda rows: [r['name'] for r in rows] == ['systematic-debugging'],
            limit_ms=15000,
            interval_ms=200,
        )
        filtered = probe()
        ok('搜索过滤生效（debug 只剩 systematic-debugging）',
           [r['name'] for r in filtered] == ['systematic-debugging'], str([r['name'] for r in filtered]))
        page.screenshot(path='%s/09-search.png' % OUT, full_page=True)

        box.fill('不存在的关键字xyz')
        wait_until('等待空结果提示', body_text, lambda text: labels['empty'] in text, limit_ms=15000, interval_ms=200)
        ok('空结果显示提示文案', labels['empty'] in body_text())
        page.screenshot(path='%s/10-empty.png' % OUT, full_page=True)

        box.fill('')
        wait_until('清空搜索后恢复 15 行', probe, lambda rows: len(rows) == 15, limit_ms=15000, interval_ms=200)
        ok('清空搜索后恢复 15 行', len(probe()) == 15)

        # 收尾：把配置归零，别把实验状态留在验证 profile 里
        click_batch('resetAll')
        final_rows = settle('收尾恢复默认', all_on)
        ok('收尾后恢复全开', all_on(final_rows) and all_on(probe()))
        final_cfg = wait_cfg('收尾后禁言表为空', lambda c: not c.get('disabled'))

        print('=== superpowers 配置摘要（验证收尾后）===', flush=True)
        print(patch_summary(read_patch()), flush=True)
        ok('收尾后禁言表为空', not final_cfg.get('disabled'), patch_summary(read_patch()))

        ok('页面无 JS 运行时错误', len(errors) == 0, '; '.join(errors[:3]))
    finally:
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
    # 异常只输出类型名，避免把可能含敏感信息的原始消息或 URL 打进日志
    print('ERROR 脚本异常: ' + type(err).__name__, file=sys.stderr, flush=True)
    failures.append(type(err).__name__)

print()
print('FAILURES: ' + (', '.join(failures) if failures else 'none'))
sys.exit(1 if failures else 0)
