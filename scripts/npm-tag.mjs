#!/usr/bin/env node
/**
 * 版本号 -> npm dist-tag。
 *
 * `-dsh.N` 是本仓基线上的演进线，发布时必须显式用 `dsh` 标签：
 * npm publish 不带 --tag 时默认写 latest，装稳定版的用户就会拿到 -dsh 产物。
 * 其余带预发布段（含 `-`，如 alpha/rc）的版本走 `next`，绝不抢占 latest；
 * 只有正式版本才保持 latest 语义。
 *
 * 用法：node scripts/npm-tag.mjs <版本号>
 * 输出：dsh、next 或 latest
 */

import { fileURLToPath } from 'node:url'

/**
 * @param {string} version 形如 8.1.9、8.2.0-rc.1 或 8.1.9-dsh.1 的版本号
 * @returns {'dsh' | 'next' | 'latest'}
 */
export function npmTagFor(version) {
  if (typeof version !== 'string' || version.length === 0) {
    throw new Error('版本号不能为空')
  }
  if (/-dsh\./.test(version)) return 'dsh'
  // 正式版本号不含 '-'；带预发布段（alpha/rc 等）的版本不能占 latest
  return version.includes('-') ? 'next' : 'latest'
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const version = process.argv[2]
  if (!version) {
    console.error('用法：node scripts/npm-tag.mjs <版本号>')
    process.exit(2)
  }
  console.log(npmTagFor(version))
}
