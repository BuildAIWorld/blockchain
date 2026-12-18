import { existsSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'

const local = resolve('.local/cargo')
if (existsSync(local + '/bin/cargo')) {
  process.env.CARGO_HOME = local
  process.env.RUSTUP_HOME = resolve('.local/rustup')
  process.env.PATH = local + '/bin:' + process.env.PATH
}
function cargo(...args) {
  return execFileSync('cargo', [...args, '--locked'], {
    cwd: 'contracts',
    stdio: ['ignore', 'pipe', 'inherit'],
  })
}
process.stdout.write(cargo('test'))
cargo('build', '--release', '--target', 'wasm32v1-none')
writeFileSync('sdk/headers.ts', cargo('run', '--example', 'headers'))
