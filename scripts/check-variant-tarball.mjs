#!/usr/bin/env node
/**
 * 双包名变体 tarball 自检。
 *
 * 背景：release.yml 先发布 @wenaixi/dsh-superpower，再用 pack-variant.mjs 生成并发布
 * 无 scope 的 dsh-superpower。变体的漂移点（package.json name、cordis.patch.yml 的 name、
 * 客户端 loader id、PACKAGE_NAME）若只在发版时暴露，主包已经发出去了，形成半发布。
 * 所以 CI 每次都对真实 tarball 跑一遍本脚本，而不是等 tag。
 *
 * cordis.patch.yml 的 id 是配置寻址路径（与 SETTINGS_NAMESPACE 同源），不随包名变化：
 * 这里断言它保持源包的稳定值，只有 name 跟着安装后的包名走。把 id 也改成包名会让
 * 已保存的用户配置失联，是比包名漂移更隐蔽的错误。
 *
 * 用法：node scripts/check-variant-tarball.mjs <tarball路径> <目标包名> [期望的 patch id]
 * 退出码：0 通过；1 断言失败；2 用法错误。
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

/** 读 NUL 结尾的定长字段。 */
function cString(buffer) {
  const end = buffer.indexOf(0);
  return buffer.subarray(0, end === -1 ? buffer.length : end).toString('utf8');
}

/** 解析 pax 扩展头里的 `长度 key=value\n` 记录。 */
function parsePaxRecords(buffer) {
  const records = {};
  let offset = 0;
  while (offset < buffer.length) {
    const space = buffer.indexOf(0x20, offset);
    if (space === -1) break;
    const length = Number(buffer.subarray(offset, space).toString('utf8'));
    if (!Number.isInteger(length) || length <= 0 || offset + length > buffer.length) break;
    const record = buffer.subarray(space + 1, offset + length - 1).toString('utf8');
    const eq = record.indexOf('=');
    if (eq !== -1) records[record.slice(0, eq)] = record.slice(eq + 1);
    offset += length;
  }
  return records;
}

/**
 * 不依赖外部 tar 命令的极简解包：只需要拿到条目名与内容。
 * 支持 ustar 的 prefix 字段、pax 扩展头（x）与 GNU 长文件名（L）。
 */
export function readTarEntries(archive) {
  const data = gunzipSync(archive);
  const entries = new Map();
  let offset = 0;
  let pendingPath = null;
  while (offset + 512 <= data.length) {
    const header = data.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    const name = cString(header.subarray(0, 100));
    const prefix = cString(header.subarray(345, 500));
    const sizeField = cString(header.subarray(124, 136)).trim();
    const size = sizeField === '' ? 0 : Number.parseInt(sizeField, 8);
    const type = String.fromCharCode(header[156] || 0);
    const body = data.subarray(offset + 512, offset + 512 + size);
    const fullName = pendingPath ?? (prefix ? `${prefix}/${name}` : name);
    pendingPath = null;
    if (type === 'x') {
      pendingPath = parsePaxRecords(body).path ?? null;
    } else if (type === 'L') {
      pendingPath = cString(body);
    } else if (type === '0' || type === '\0') {
      entries.set(fullName, Buffer.from(body));
    }
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  return entries;
}

// 与 pack-variant.mjs 第 4 步自检同源：loader 调用与 id 之间可能夹注释行。
const LOADER_ID_RE = /__ModuleLoader__\.load\(\{[^}]*?\bid:\s*(['"])(.*?)\1/;
const PACKAGE_CONSTANT_RE = /^\s*var PACKAGE_NAME = (['"])(.*?)\1/m;

/** 从 cordis.patch.yml 里取出 id 与 name（行内可能带列表前缀与引号）。 */
function patchFields(text) {
  const fields = {};
  for (const line of text.split('\n')) {
    const match = /^\s*(?:-\s*)?(id|name):\s*(.*?)\s*$/.exec(line);
    if (match) fields[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
  }
  return fields;
}

/**
 * 断言 tarball 内四处运行时寻址字段。
 * entries 是 Map<路径, Buffer>，路径形如 `package/package.json`。
 */
export function checkVariantEntries(entries, targetName, expectedId) {
  const problems = [];
  const read = (path) => entries.get(path)?.toString('utf8');

  const manifestText = read('package/package.json');
  if (manifestText === undefined) {
    problems.push('tarball 缺少 package/package.json');
  } else {
    try {
      const manifest = JSON.parse(manifestText);
      if (manifest.name !== targetName) {
        problems.push(`package.json name 为 ${manifest.name}，应为 ${targetName}`);
      }
    } catch (error) {
      problems.push('package.json 无法解析: ' + error.message);
    }
  }

  const patchText = read('package/cordis.patch.yml');
  if (patchText === undefined) {
    problems.push('tarball 缺少 package/cordis.patch.yml');
  } else {
    const fields = patchFields(patchText);
    if (fields.name !== targetName) {
      problems.push(`cordis.patch.yml name 为 ${fields.name}，应为 ${targetName}`);
    }
    if (fields.id !== expectedId) {
      problems.push(`cordis.patch.yml id 为 ${fields.id}，应保持稳定值 ${expectedId}（配置寻址路径不随包名变化）`);
    }
  }

  const clientText = read('package/lib/client.js');
  if (clientText === undefined) {
    problems.push('tarball 缺少 package/lib/client.js');
  } else {
    const loaderId = LOADER_ID_RE.exec(clientText)?.[2];
    const packageConstant = PACKAGE_CONSTANT_RE.exec(clientText)?.[2];
    if (loaderId !== targetName) {
      problems.push(`客户端 loader id 为 ${loaderId}，应为 ${targetName}`);
    }
    if (packageConstant !== targetName) {
      problems.push(`客户端 PACKAGE_NAME 为 ${packageConstant}，应为 ${targetName}`);
    }
  }

  if (problems.length > 0) {
    throw new Error('[variant] FAIL:\n- ' + problems.join('\n- '));
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [tarball, targetName, expectedId = 'superpowers'] = process.argv.slice(2);
  if (!tarball || !targetName) {
    console.error('[variant] 用法：node scripts/check-variant-tarball.mjs <tarball> <目标包名> [期望的 patch id]');
    process.exit(2);
  }
  try {
    checkVariantEntries(readTarEntries(readFileSync(tarball)), targetName, expectedId);
    console.log(`[variant] OK ${targetName}: package.json / cordis.patch.yml / loader id / PACKAGE_NAME 一致（patch id 保持 ${expectedId}）`);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
