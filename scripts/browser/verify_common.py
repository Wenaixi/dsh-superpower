"""浏览器验收脚本的共享边界：隔离守卫、脱敏摘要、结构解析与条件等待。

只依赖标准库与 PyYAML；不启动浏览器、不访问真实 DSH 主实例。
"""

import json
import os
import re
import time
from pathlib import Path
from urllib.parse import urlsplit

import yaml

LOOPBACK_HOSTS = {'127.0.0.1', 'localhost', '::1'}
_SAFE_SKILL_KEY = re.compile(r'^[a-z0-9][a-z0-9-]{0,63}$')


class VerifyFailure(Exception):
    """等待超时、目标不可点击或结构断言不满足。"""


class VerifyGuardError(Exception):
    """隔离守卫拒绝执行。"""


def _is_within(child, parent):
    try:
        child.relative_to(parent)
        return True
    except ValueError:
        return False


def assert_isolated_target(url, paths=None, *, env=None, home=None):
    """拒绝非隔离目标：必须显式 opt-in、回环、显式非 3080 端口、一次性绝对路径。"""
    env = os.environ if env is None else env
    if env.get('DSH_VERIFY_ISOLATED') != '1':
        raise VerifyGuardError('必须显式设置 DSH_VERIFY_ISOLATED=1 确认目标是隔离实例')
    try:
        parts = urlsplit(str(url))
    except ValueError:
        raise VerifyGuardError('URL 无法解析') from None
    if parts.scheme not in ('http', 'https'):
        raise VerifyGuardError('URL 必须使用 http/https')
    if parts.username is not None or parts.password is not None:
        raise VerifyGuardError('URL 不得携带 userinfo')
    if parts.hostname not in LOOPBACK_HOSTS:
        raise VerifyGuardError('只允许回环地址（127.0.0.1/localhost/::1）')
    try:
        port = parts.port
    except ValueError:
        raise VerifyGuardError('URL 端口非法') from None
    if port is None:
        raise VerifyGuardError('URL 必须显式指定端口')
    if port == 3080:
        raise VerifyGuardError('拒绝操作 3080 主实例端口')
    if 'token' in parts.query.lower() or 'secret' in parts.query.lower():
        raise VerifyGuardError('URL 查询串不得包含 token/secret 参数')

    home_dir = (Path.home() if home is None else Path(home)).resolve()
    real_dsh = (home_dir / '.dsh').resolve()
    dsh_home = None
    dsh_home_env = env.get('DSH_HOME')
    if dsh_home_env:
        dsh_home = Path(dsh_home_env).expanduser().resolve()
        if dsh_home == real_dsh or _is_within(dsh_home, real_dsh):
            raise VerifyGuardError('DSH_HOME 不得指向真实 ~/.dsh')
    for label, raw in (paths or {}).items():
        if raw is None or str(raw) == '':
            continue
        p = Path(raw).expanduser()
        if not p.is_absolute():
            raise VerifyGuardError('%s 必须使用绝对路径' % label)
        resolved = p.resolve()
        if resolved == real_dsh or _is_within(resolved, real_dsh):
            raise VerifyGuardError('%s 不得位于真实 ~/.dsh 之下' % label)
    profile = (paths or {}).get('profile')
    if profile and dsh_home is not None:
        p = Path(profile).expanduser().resolve()
        profiles_root = (dsh_home / 'profiles').resolve()
        if not _is_within(p, profiles_root):
            raise VerifyGuardError('PROFILE_DIR 必须位于 DSH_HOME/profiles/<name> 下')
    return True


def child_env(env=None):
    """子进程最小 env：移除 Web 令牌与其它 DSH 令牌/密钥变量，保留运行所需项。"""
    result = dict(os.environ if env is None else env)
    result.pop('DSH_WEB_TOKEN', None)
    for key in list(result):
        upper = key.upper()
        if upper.startswith('DSH_') and ('TOKEN' in upper or 'SECRET' in upper):
            result.pop(key, None)
    return result


def load_superpowers_config(patch_text):
    """按 YAML 结构读取 superpowers 条目的 config；绝不按原始子串猜测。"""
    try:
        tree = yaml.safe_load(patch_text) if patch_text and patch_text.strip() else []
    except yaml.YAMLError:
        return {}
    if not isinstance(tree, list):
        return {}
    for entry in tree:
        if isinstance(entry, dict) and entry.get('id') == 'superpowers':
            cfg = entry.get('config')
            return dict(cfg) if isinstance(cfg, dict) else {}
    return {}


def patch_summary(patch_text):
    """只输出本插件的 disabled 布尔摘要与 language，不打印其它插件/原始 YAML。"""
    cfg = load_superpowers_config(patch_text)
    disabled = cfg.get('disabled')
    if isinstance(disabled, dict):
        safe_disabled = {
            key: value
            for key, value in sorted(disabled.items())
            if isinstance(key, str) and _SAFE_SKILL_KEY.match(key) and isinstance(value, bool)
        }
    elif disabled is None:
        safe_disabled = {}
    else:
        safe_disabled = {'<invalid-disabled>': 'only-boolean-map-printed'}
    language = cfg.get('language')
    if language is not None and (not isinstance(language, str) or len(language) > 32):
        language = '<invalid-language>'
    return 'superpowers: disabled=%s language=%s' % (
        json.dumps(safe_disabled, ensure_ascii=False, sort_keys=True),
        json.dumps(language, ensure_ascii=False),
    )


def wait_until(label, probe, predicate, *, limit_ms=30000, interval_ms=200, sleep=None):
    """轮询到 predicate(probe()) 为真；超时抛 VerifyFailure，绝不返回末帧。"""
    if sleep is None:
        sleep = time.sleep
    waited = 0
    while True:
        value = probe()
        if predicate(value):
            return value
        if waited >= limit_ms:
            raise VerifyFailure('%s：%dms 内未满足等待条件' % (label, limit_ms))
        sleep(interval_ms / 1000.0)
        waited += interval_ms


def wait_stable(label, probe, predicate, *, limit_ms=30000, interval_ms=300, sleep=None):
    """等待连续两次读数一致且满足 predicate；超时抛 VerifyFailure。"""
    if sleep is None:
        sleep = time.sleep
    waited = 0
    previous = probe()
    while True:
        sleep(interval_ms / 1000.0)
        waited += interval_ms
        current = probe()
        if predicate(current) and current == previous:
            return current
        previous = current
        if waited >= limit_ms:
            raise VerifyFailure('%s：%dms 内未稳定到期望状态' % (label, limit_ms))


def ensure_enabled(element, label):
    """目标必须存在且未禁用，否则抛 VerifyFailure（拒绝点击 disabled 目标）。"""
    if element is None:
        raise VerifyFailure('找不到可点击目标：%s' % label)
    ready = element.evaluate(
        '(el) => el.getAttribute("aria-disabled") !== "true" && el.disabled !== true'
    )
    if not ready:
        raise VerifyFailure('目标被禁用，拒绝点击：%s' % label)


def wait_switches_idle(page, switch_selector, *, limit_ms=30000, interval_ms=200, sleep=None):
    expr = (
        '() => Array.from(document.querySelectorAll('
        + json.dumps(switch_selector)
        + ')).every((el) => el.getAttribute("aria-disabled") !== "true" && el.disabled !== true)'
    )
    wait_until(
        '等待所有开关解除禁用',
        lambda: bool(page.evaluate(expr)),
        lambda ready: ready,
        limit_ms=limit_ms,
        interval_ms=interval_ms,
        sleep=sleep,
    )


def click_switch_when_idle(page, row_selector, skill, *, limit_ms=30000, interval_ms=200, sleep=None):
    wait_switches_idle(
        page,
        row_selector + ' [role="switch"]',
        limit_ms=limit_ms,
        interval_ms=interval_ms,
        sleep=sleep,
    )
    element = page.query_selector('%s:has-text("%s") [role="switch"]' % (row_selector, skill))
    ensure_enabled(element, '技能开关 %s' % skill)
    element.evaluate('(el) => el.click()')


def click_button_when_idle(page, bar_selector, switch_selector, label, *, limit_ms=30000, interval_ms=200, sleep=None):
    wait_switches_idle(
        page,
        switch_selector,
        limit_ms=limit_ms,
        interval_ms=interval_ms,
        sleep=sleep,
    )
    buttons = page.query_selector_all(bar_selector + ' button')
    target = next((b for b in buttons if (b.inner_text() or '').strip() == label), None)
    ensure_enabled(target, '按钮 %s' % label)
    target.evaluate('(el) => el.click()')


def wait_patch(label, read_text, predicate, *, limit_ms=30000, interval_ms=200, sleep=None):
    """轮询 cordis.patch.yml 的结构化配置直到 predicate 成立。"""
    return wait_until(
        label,
        lambda: load_superpowers_config(read_text()),
        predicate,
        limit_ms=limit_ms,
        interval_ms=interval_ms,
        sleep=sleep,
    )
