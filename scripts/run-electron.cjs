'use strict'

/**
 * Electron 启动器。
 * 宿主若是 Electron 应用（WorkBuddy 本身），会向子进程注入 ELECTRON_RUN_AS_NODE=1，
 * 导致 electron.exe 退化成纯 Node、app 模块不可用。这里显式剥离后再启动。
 */
const path = require('node:path')
const fs = require('node:fs')
const { spawn } = require('node:child_process')

function electronBinary() {
  try {
    const p = require('electron')
    if (typeof p === 'string' && fs.existsSync(p)) return p
  } catch (_) { /* fallback */ }
  const win = path.join(__dirname, '..', 'node_modules', 'electron', 'dist', 'electron.exe')
  if (fs.existsSync(win)) return win
  throw new Error('找不到 Electron 可执行文件，请先执行 npm install 或 node node_modules/electron/install.js')
}

const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
delete env.ELECTRON_NO_ATTACH_CONSOLE

const child = spawn(electronBinary(), process.argv.slice(2), { stdio: 'inherit', env })
child.on('error', (err) => { console.error(err); process.exit(1) })
child.on('exit', (code, signal) => process.exit(code == null ? (signal ? 1 : 0) : code))
