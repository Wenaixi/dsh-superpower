/**
 * 构造 `npm pack --pack-destination` 的参数值。
 *
 * Windows 下 npm 是 npm.cmd，execFileSync 只能经 shell 调用；shell 模式里
 * Node 只用空格拼接参数、不做转义，含空格的目录必须整体加引号，否则
 * cmd 会把一个路径拆成两段。POSIX 不经 shell，原样传入即可：此时加引号
 * 会成为路径的一部分，反而找不到目录。
 *
 * @param {string} outDir 打包输出目录
 * @param {NodeJS.Platform} [platform] 目标平台，默认当前平台
 * @returns {string} 传给 --pack-destination 的字符串
 */
export function packDestination(outDir, platform = process.platform) {
  return platform === 'win32' ? `"${outDir}"` : outDir
}
