/**
 * 密钥类环境变量的文档示例只能暴露存在性（发现 #20）。
 *
 * systematic-debugging 的示例曾写 `env | grep IDENTITY`：变量存在时会把完整
 * 密钥值打印进终端或 CI 日志。这里静态扫描 skills/ 下的 Markdown，禁止
 * 「打印环境变量值」的写法，只允许 `printenv NAME >/dev/null` 这类存在性判断。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const skillsDir = join(root, 'skills')

function walk(dir) {
  const files = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) files.push(...walk(full))
    else if (statSync(full).isFile()) files.push(full)
  }
  return files
}

/**
 * 判断一行是否会打印环境变量的值。
 * @param {string} line
 * @returns {string|null} 泄漏原因，安全写法返回 null
 */
function leakyPattern(line, options = {}) {
  // PowerShell 读取环境变量放在通用 echo 规则之前，保证给出正确的泄漏原因。
  // USERNAME 是身份而不是密钥（diagnosing-superpowers 的 icacls 授权需要它），
  // 只豁免这一个名字；其余变量名一律按泄漏处理。
  const psEnvNames = [...line.matchAll(/\$(?:env:|\{env:)([A-Za-z_][A-Za-z0-9_]*)/gi)].map((m) => m[1])
  if (psEnvNames.some((name) => !/^USERNAME$/i.test(name))) {
    return 'PowerShell $env: 读取会打印环境变量的值'
  }
  if (/\bGet-(?:ChildItem|Item|Content)\b[^\n]*\bEnv:(?:\/|\\|$|\s|[A-Za-z_])/i.test(line)) {
    return 'PowerShell Env: 驱动器读取会打印环境变量的值'
  }

  // printenv 不分大小写，裸调用也会输出全部变量；只有 stdout 重定向空设备才是存在性判断。
  // 2>/dev/null 只丢弃 stderr，不能当作 stdout 已静默。
  if (/\bprintenv\b/i.test(line) && !hasStdoutNullRedirect(line)) {
    return 'printenv 输出环境变量且未把 stdout 重定向到空设备（2>/dev/null 只丢弃 stderr）'
  }

  // env 命令输出全部环境变量（裸 env、env | ...、env > ...）；
  // 不匹配 shebang `/usr/bin/env bash` 或 `env FOO=1 cmd` 这类仅设置变量的用法。
  if (/\benv\b(?:\s+-\S+)*\s*(?:\||>|$)/m.test(line) && !hasStdoutNullRedirect(line)) {
    return 'env 输出全部环境变量'
  }

  // echo/printf 展开 $VAR 或 ${VAR} 会把值写进终端。${VAR:+SET} / ${VAR:-UNSET}
  // 只暴露存在性，是允许的安全写法；其它参数展开（含裸 $VAR）一律拒绝。
  if (/\b(?:echo|printf)\b/.test(line)) {
    for (const match of line.matchAll(/\$\{?([A-Za-z_][A-Za-z0-9_]*)/g)) {
      const operator = line.slice(match.index + match[0].length, match.index + match[0].length + 2)
      if (operator === ':+' || operator === ':-') continue
      /* 非 Markdown 的随包脚本里，echo/printf 常打印内部局部变量（$n/$plan/$line 等）。
         对这些文件只在变量名具有密钥语义时判定泄漏；文档保持原有的全变量名规则。 */
      if (options.codeFile && !/(?:SECRET|TOKEN|PASSWORD|PASSWD|IDENTITY|CREDENTIAL|AUTH|API_KEY|PRIVATE_KEY|_KEY$)/i.test(match[1])) {
        continue
      }
      return `echo/printf 展开了 $${match[1]}，会把变量值打印出来`
    }
  }

  // set 会输出全部变量，管道给 grep 只是过滤，值仍会出现在输出里。
  if (/\bset\s*\|\s*grep/.test(line)) return 'set | grep 会把变量值打印出来'

  // 直接读取环境文件等同于打印其中的密钥。
  if (/\b(?:cat|less|head|tail|grep|source)\b[^\n]*?(?:^|[\s/])\.env(?:\.[A-Za-z0-9_-]+)?\b/.test(line)) {
    return '直接读取 .env 环境文件会打印其中的密钥'
  }

  return null
}

function hasStdoutNullRedirect(line) {
  // 先只丢弃 stderr 重定向，再判断剩余的 stdout 是否重定向到 /dev/null 或 NUL。
  const withoutStderr = line
    .replace(/2>\s*\/dev\/null/gi, '')
    .replace(/2>\s*NUL\b/gi, '')
  return /(?:^|[^0-9])>\s*(?:\/dev\/null|NUL)\b/i.test(withoutStderr)
}

function scanForLeaks(dir) {
  const violations = []
  for (const file of walk(dir)) {
    readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .forEach((line, index) => {
        const why = leakyPattern(line, { codeFile: !file.toLowerCase().endsWith('.md') })
        if (why) violations.push(`${file}:${index + 1}: ${why}: ${line.trim()}`)
      })
  }
  return violations
}

test('skills 随包文档与脚本不打印密钥类环境变量的值', () => {
  assert.deepEqual(scanForLeaks(skillsDir), [])
})

test('泄漏检查可失败：旧写法必须被识别，安全写法必须放行', () => {
  // 原有两种写法
  assert.ok(leakyPattern('env | grep IDENTITY || echo "IDENTITY not in environment"'))
  assert.ok(leakyPattern('printenv IDENTITY'))
  // 本轮补齐的漏检写法：每种都必须给出原因
  assert.ok(leakyPattern('echo "$IDENTITY"'))
  assert.ok(leakyPattern('echo "${IDENTITY}"'))
  assert.ok(leakyPattern('printf "%s\\n" "$IDENTITY"'))
  assert.ok(leakyPattern('printenv identity'))
  assert.ok(leakyPattern('set | grep IDENTITY'))
  assert.ok(leakyPattern('cat .env'))
  assert.ok(leakyPattern('grep IDENTITY .env.local'))
  // 第 38 轮补齐：裸命令、env 全量输出、PowerShell 读取与 stderr 重定向误放行
  for (const leaky of [
    'printenv',
    'env | sort',
    'env > /tmp/env.out',
    'Write-Output $env:API_KEY',
    'echo $env:IDENTITY',
    'Get-ChildItem Env:',
    'Get-Item Env:IDENTITY',
    'printenv IDENTITY 2>/dev/null',
  ]) {
    assert.ok(leakyPattern(leaky), '必须识别为泄漏: ' + leaky)
  }
  // 安全写法：存在性判断与只暴露存在性的参数展开
  assert.equal(
    leakyPattern('printenv IDENTITY >/dev/null && echo "IDENTITY: SET" || echo "IDENTITY: UNSET"'),
    null,
  )
  assert.equal(leakyPattern('echo "IDENTITY: ${IDENTITY:+SET}${IDENTITY:-UNSET}"'), null)
  assert.equal(leakyPattern('printenv IDENTITY 2>/dev/null >/dev/null'), null)
  assert.equal(leakyPattern('env >/dev/null'), null)
  assert.equal(leakyPattern('#!/usr/bin/env bash'), null, 'shebang 的 env 不是输出环境变量')
  assert.equal(leakyPattern('env FOO=1 node app.js'), null, 'env FOO=1 cmd 只是设置变量后执行命令')
  // #31：USERNAME 是身份不是密钥，icacls 授权必须能写；豁免不得扩散到其它变量名
  assert.equal(
    leakyPattern('icacls $dir /inheritance:r /grant:r "${env:USERNAME}:(OI)(CI)F"'),
    null,
    'USERNAME 不应被判为密钥泄漏',
  )
  assert.ok(leakyPattern('icacls $dir /grant:r "$env:API_KEY:(OI)(CI)F"'), '其它变量名不得被豁免')
})

test('守卫覆盖随包脚本与 stderr 绕过（临时夹具）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sp-secret-scan-'))
  try {
    writeFileSync(join(dir, 'doc.md'), 'printenv IDENTITY 2>/dev/null\n')
    writeFileSync(join(dir, 'demo.sh'), '#!/usr/bin/env bash\nenv | sort\nprintenv\n')
    mkdirSync(join(dir, 'bin'), { recursive: true })
    writeFileSync(join(dir, 'bin', 'probe-loop'), 'Write-Output $env:API_KEY\n')
    const violations = scanForLeaks(dir)
    assert.ok(violations.some((v) => v.includes('doc.md') && v.includes('stderr')), 'md 里的 stderr 绕过必须检出: ' + violations.join('\n'))
    assert.ok(violations.some((v) => v.includes('demo.sh') && v.includes('env 输出')), '.sh 里的 env 全量输出必须检出: ' + violations.join('\n'))
    assert.ok(violations.some((v) => v.includes('probe-loop') && v.includes('PowerShell')), '无扩展名脚本里的 PowerShell 读取必须检出: ' + violations.join('\n'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
