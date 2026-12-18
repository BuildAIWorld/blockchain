import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { VaraReader, varaConfig } from '@myaiworld/vara'
import { installGear, args } from './gear.mjs'

export async function runWithNetwork(task, [network, ...extra], commands = {}) {
  const smoke = fileURLToPath(new URL('../scripts/vara-local.mjs', import.meta.url))
  commands = { ...commands, smoke: [process.execPath, smoke] }
  let node,
    app,
    stopping = false
  function stop() {
    if (stopping) return
    stopping = true
    app?.kill('SIGTERM')
    node?.kill('SIGINT')
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)

  async function ensureLocal(reader) {
    try {
      await reader.status()
      console.log('复用已验证的本机 Vara 开发节点')
      return
    } catch (error) {
      if (error.cause?.code !== 'ECONNREFUSED')
        throw Error('9944 端口未通过本机开发链校验，请检查占用进程')
    }
    if (stopping) return
    node = spawn(installGear(), args, { stdio: 'inherit' })
    node.once('exit', () => {
      if (!stopping) {
        console.error('Gear 节点意外退出')
        process.exitCode = 1
        stop()
      }
    })
    await once(node, 'spawn')
    for (let i = 0; i < 120 && !stopping; i++) {
      await delay(500)
      try {
        await reader.status()
        return
      } catch (error) {
        if (error.cause?.code !== 'ECONNREFUSED') throw error
      }
    }
    if (!stopping) throw Error('本机节点启动超时')
  }

  async function run() {
    if (
      !(Object.hasOwn(commands, task) || task === 'node') ||
      extra.length ||
      (network !== undefined && task !== 'dev' && task !== 'start')
    )
      throw Error('用法 npm run dev -- dev|test|main')
    if (network !== undefined) process.env.VARA_NETWORK = network
    const config = varaConfig()
    process.env.VARA_NETWORK = config.environment
    const reader = new VaraReader(config)
    if (config.environment === 'dev') {
      await ensureLocal(reader)
    } else {
      if (task === 'smoke' || task === 'node') throw Error('本机节点与本地签名测试仅允许 dev 模式')
      try {
        await reader.status()
      } catch {
        throw Error(
          'Vara ' +
            config.environment +
            ' 网络不可用或校验失败，请核对 HTTPS RPC。未切换至其他网络。',
        )
      }
    }
    if (stopping) return
    console.log('Vara', config.environment.toUpperCase(), config.symbol, '创世哈希校验通过')
    if (task === 'node') {
      if (node) await once(node, 'exit')
      return
    }
    const [executable, ...params] = commands[task]
    app = spawn(executable, params, { stdio: 'inherit' })
    const [code] = await once(app, 'exit')
    if (!stopping) process.exitCode = code ?? 1
  }

  try {
    await run()
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  } finally {
    stop()
  }
}
if (import.meta.main) await runWithNetwork(process.argv[2], process.argv.slice(3))
