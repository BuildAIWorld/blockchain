import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join, resolve } from 'node:path'

const version = '2.2.1'
const targets = {
  'darwin-arm64': [
    'aarch64-apple-darwin',
    'ea456a1fcef21015cef6722d56795ba266a8d8792c0971944cb0dc683d8118bd',
  ],
  'darwin-x64': [
    'x86_64-apple-darwin',
    '29afbb58b027a80049cafa93abf1df27edb9c0b27f1e50e673bad226fa9bab1d',
  ],
  'linux-arm64': [
    'aarch64-unknown-linux-gnu',
    'ed6a5eeb7f03e5bdd31c9842543980aec104a9fb56710a96e4e45186d48579fd',
  ],
  'linux-x64': [
    'x86_64-unknown-linux-gnu',
    'b1731fc0576d73feae1d5419569e14e765328ea0e1f5ca191d3adfefe9fd675c',
  ],
}
const home = fileURLToPath(new URL('../.local/', import.meta.url))
const bin = join(home, 'bin', 'gear')

export function installGear(archive) {
  if (!existsSync(bin)) {
    const target = targets[process.platform + '-' + process.arch]
    if (!target) throw Error('Gear 自动安装支持 macOS 和 Linux 的 arm64 / x64')
    const [triple, digest] = target
    mkdirSync(join(home, 'bin'), { recursive: true, mode: 0o700 })
    const tmp = mkdtempSync(join(home, 'setup-'))
    try {
      if (!archive) {
        const url = 'https://get.gear.rs/gear-v' + version + '-' + triple + '.tar.xz'
        console.log('下载 Gear', url)
        archive = join(tmp, 'gear.tar.xz')
        execFileSync(
          'curl',
          ['-fsSL', '--proto', '=https', '--max-time', '180', '--retry', '2', '-o', archive, url],
          { stdio: 'inherit' },
        )
      }
      if (createHash('sha256').update(readFileSync(archive)).digest('hex') !== digest)
        throw Error('Gear 压缩包 SHA-256 不匹配，已取消安装')
      execFileSync('tar', ['-xJf', resolve(archive), '-C', tmp, 'gear'])
      renameSync(join(tmp, 'gear'), bin)
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  }
  const actual = execFileSync(bin, ['--version'], { encoding: 'utf8' }).trim()
  if (!actual.startsWith('gear ' + version + '-')) throw Error('需要 Gear ' + version)
  console.log(actual, bin)
  return bin
}

export const args = [
  '--dev',
  '--base-path',
  join(home, 'data'),
  '--reserved-only',
  '--no-mdns',
  '--no-prometheus',
  '--no-telemetry',
  '--rpc-methods',
  'Safe',
  '--rpc-cors',
  'http://127.0.0.1:5173',
  '--listen-addr',
  '/ip4/127.0.0.1/tcp/0',
  '--rpc-port',
  '9944',
]

if (import.meta.main) installGear(process.argv[2])
