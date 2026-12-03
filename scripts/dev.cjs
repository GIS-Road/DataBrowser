/* 一条命令起开发态：Vite dev server + Electron，热更新可用。 */
const path = require('node:path')
const { spawn } = require('node:child_process')

async function main() {
  const { createServer } = require('vite')
  const root = path.join(__dirname, '..')
  const server = await createServer({
    configFile: path.join(root, 'vite.config.mjs'),
    server: { port: 5173, strictPort: true }
  })
  await server.listen()
  const local = server.resolvedUrls && server.resolvedUrls.local[0]
  if (!local) throw new Error('Vite dev server 未返回本地地址')

  const electronBin = require('electron')
  const env = { ...process.env, VITE_DEV_SERVER_URL: local }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.ELECTRON_NO_ATTACH_CONSOLE
  const child = spawn(electronBin, ['.'], {
    cwd: root,
    stdio: 'inherit',
    env
  })
  const shutdown = () => {
    try { server.close() } catch (_) { /* ignore */ }
    process.exit(0)
  }
  child.on('exit', shutdown)
  process.on('SIGINT', () => { try { child.kill() } catch (_) {} shutdown() })
  console.log('[dev] Vite: ' + local)
  console.log('[dev] Electron 启动中…')
}

main().catch((err) => { console.error(err); process.exit(1) })
