import { existsSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'

const local = resolve('.local/cargo')
if (existsSync(local + '/bin/cargo')) {
  process.env.CARGO_HOME = local
  process.env.RUSTUP_HOME = resolve('.local/rustup')
  process.env.PATH = local + '/bin:' + process.env.PATH
}
function cargo(cwd, ...args) {
  return execFileSync('cargo', [...args, '--locked'], {
    cwd,
    stdio: ['ignore', 'pipe', 'inherit'],
  })
}
for (const [cwd, filename] of [
  ['contracts/birth', 'birthHeaders'],
  ['contracts/genesis', 'genesisHeaders'],
  ['contracts', 'headers'],
  ['contracts/land', 'landHeaders'],
  ['contracts/gather', 'gatherHeaders'],
]) {
  if (process.argv.includes('--genesis') && !['birthHeaders', 'genesisHeaders'].includes(filename))
    continue
  process.stdout.write(cargo(cwd, 'test'))
  cargo(cwd, 'build', '--release', '--target', 'wasm32v1-none')
  writeFileSync('sdk/' + filename + '.ts', cargo(cwd, 'run', '--example', 'headers'))
}
