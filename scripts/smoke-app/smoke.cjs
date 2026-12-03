'use strict'

/**
 * 真实 Electron 冒烟测试：启动完整应用（含 preload 与全部 IPC handler），
 * 检查演示数据是否经 IPC 正确渲染到网格，并输出一张界面截图。
 * 运行：npm run smoke
 */
const path = require('node:path')
const fs = require('node:fs')
const { app } = require('electron')
const main = require('../../src/main/index.cjs')

const OUT = path.join(__dirname, '..', '..', 'app-preview.png')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const consoleErrors = []

async function run() {
  let win = null
  for (let i = 0; i < 60; i++) {
    win = main.getMainWindow()
    if (win && !win.isDestroyed()) break
    await sleep(100)
  }
  if (!win) throw new Error('主窗口未创建')

  win.webContents.on('console-message', (_e, level, message) => {
    if (level >= 2) consoleErrors.push(message)
  })

  for (let i = 0; i < 60; i++) {
    if (!win.webContents.isLoading()) break
    await sleep(100)
  }
  await sleep(1500)

  const probe = await win.webContents.executeJavaScript(`(() => {
    const q = (s) => document.querySelector(s)
    return {
      title: document.title,
      rows: document.querySelectorAll('table.grid tbody tr').length,
      cols: document.querySelectorAll('table.grid thead th').length,
      tabs: document.querySelectorAll('.tab').length,
      badge: q('.demo') ? q('.demo').textContent.trim() : '',
      tableLabel: q('.filterbar span') ? q('.filterbar span').textContent.trim() : '',
      status: q('.statusbar') ? q('.statusbar').textContent.replace(/\\s+/g, ' ').trim().slice(0, 220) : '',
      toast: q('.toast') ? q('.toast').textContent.trim() : '',
      hasBridge: Boolean(window.pgIngest),
      htmlLen: document.body.innerHTML.length
    }
  })()`)

  const image = await win.webContents.capturePage()
  fs.writeFileSync(OUT, image.toPNG())

  console.log('\n[smoke] 渲染层探针：')
  console.log(JSON.stringify(probe, null, 2))
  console.log('[smoke] 控制台错误：' + (consoleErrors.length ? '\n  ' + consoleErrors.join('\n  ') : '无'))
  console.log('[smoke] 截图：' + OUT)

  const ok = probe.hasBridge && probe.rows > 0 && probe.cols > 1 && probe.tabs > 0 && !probe.toast.includes('失败')
  if (!ok) {
    console.error('[smoke] 未通过：桥接/网格/Tab 未正常渲染')
    process.exitCode = 1
  } else {
    console.log('[smoke] 通过：IPC 桥接、演示数据、网格与 Tab 均已正常渲染')
  }
  app.quit()
}

app.whenReady().then(() => run().catch((err) => {
  console.error('[smoke] 异常：', err)
  process.exitCode = 1
  app.quit()
}))
