'use strict'

/**
 * Electron 主进程：窗口 + IPC 边界 + 所有 IO。
 * 渲染进程只拿到「结果」，拿不到连接串、密码、文件路径之外的原生能力。
 */
const path = require('node:path')
const fs = require('node:fs')
const { app, BrowserWindow, ipcMain, dialog, Menu, shell, safeStorage } = require('electron')
const { DbService, csvCell } = require('./db.cjs')
const connections = require('./connections.cjs')
const demo = require('./demo.cjs')
const { createIngestService } = require('./ingest.cjs')
const { fail } = require('./errors.cjs')

const db = new DbService()
let activeConnId = null
let mainWindow = null

const isLive = () => Boolean(db.live && activeConnId)
const mode = () => (isLive() ? 'live' : 'demo')

const ingest = createIngestService({
  db,
  isLive,
  describe: async (schema, table) => (isLive() ? db.describeTable(schema, table) : demo.describeTable(schema, table))
})

/* ---------------- 窗口 ---------------- */

function notifyState() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('win:state', { maximized: mainWindow.isMaximized() })
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1080,
    minHeight: 640,
    frame: false,
    titleBarStyle: 'hidden',
    backgroundColor: '#F7FAFD',
    show: false,
    title: 'DataBrowser 数据入库管理工具',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
      devTools: true
    }
  })
  Menu.setApplicationMenu(null)

  const devUrl = process.env.VITE_DEV_SERVER_URL
  if (devUrl) mainWindow.loadURL(devUrl)
  else mainWindow.loadFile(path.join(__dirname, '../../dist/renderer/index.html'))

  mainWindow.once('ready-to-show', () => { mainWindow.show(); notifyState() })
  mainWindow.on('maximize', notifyState)
  mainWindow.on('unmaximize', notifyState)
  mainWindow.webContents.on('before-input-event', (event, input) => {
    const key = String(input.key || '').toLowerCase()
    if ((input.control && input.shift && key === 'i') || key === 'f12') {
      event.preventDefault()
      mainWindow.webContents.toggleDevTools()
    }
  })
  // 外部链接一律交给系统浏览器，不在应用内导航
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
}

app.whenReady().then(() => {
  createWindow()
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow() })
})
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
app.on('before-quit', () => { db.close().catch(() => {}) })

/* ---------------- IPC 助手 ---------------- */

function handle(channel, fn) {
  ipcMain.handle(channel, async (_event, ...args) => {
    try {
      return await fn(...args)
    } catch (err) {
      console.error('[ipc] ' + channel, err)
      return fail(err, channel)
    }
  })
}

function ok(extra) { return { ok: true, ...(extra || {}) } }

function defaultCsvName(schema, table) {
  const d = new Date()
  const stamp = d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0')
  return (schema || 'public') + '_' + (table || 'data') + '_' + stamp + '.csv'
}

/* ---------------- 应用与窗口 ---------------- */

handle('app:info', () => ok({
  version: app.getVersion(),
  electron: process.versions.electron,
  node: process.versions.node,
  platform: process.platform,
  userData: app.getPath('userData'),
  encryptionAvailable: safeStorage.isEncryptionAvailable(),
  mode: mode(),
  dev: Boolean(process.env.VITE_DEV_SERVER_URL)
}))

handle('win:minimize', () => { if (mainWindow) mainWindow.minimize(); return ok() })
handle('win:maximize', () => {
  if (!mainWindow) return ok()
  if (mainWindow.isMaximized()) mainWindow.unmaximize()
  else mainWindow.maximize()
  return ok()
})
handle('win:close', () => { if (mainWindow) mainWindow.close(); return ok() })
handle('win:ismax', () => ok({ maximized: mainWindow ? mainWindow.isMaximized() : false }))

/* ---------------- 连接管理 ---------------- */

handle('conn:list', async () => {
  const r = connections.list()
  return ok({ ...r, activeId: activeConnId, mode: mode(), connection: activeConnId ? {
    id: activeConnId,
    name: db.config && db.config.name,
    host: db.config && db.config.host,
    database: db.config && db.config.database,
    user: db.config && db.config.user,
    schema: db.schema,
    hasPostgis: db.hasPostgis,
    serverVersion: db.serverVersion
  } : null })
})

handle('conn:test', async (payload) => {
  const p = { ...(payload || {}) }
  // 编辑已有连接且未重填密码时，从本机加密配置里补回
  if (!p.password && p.id) {
    const saved = connections.resolve(p.id)
    if (saved) p.password = saved.password
  }
  if (!p.host || !p.database) return { ok: false, code: 'AUTH_FAILED', title: '信息不完整', message: '请填写主机与数据库名。', hint: '端口默认 5432；用户名默认 postgres。' }
  return db.test(p)
})

handle('conn:save', async (payload) => {
  const r = connections.save(payload || {})
  return r
})

handle('conn:remove', async (id) => {
  if (id === activeConnId) { await db.close(); activeConnId = null }
  return connections.remove(id)
})

handle('conn:activate', async (id) => {
  const cfg = connections.resolve(id)
  if (!cfg) return { ok: false, code: 'AUTH_FAILED', title: '连接不存在', message: '找不到该连接配置。', hint: '请重新新建连接。' }
  const r = await db.activate(cfg)
  if (!r.ok) return r
  activeConnId = id
  return ok({ mode: mode(), connection: r })
})

handle('conn:deactivate', async () => {
  await db.close()
  activeConnId = null
  return ok({ mode: 'demo' })
})

/* ---------------- 对象树 / 数据 / 导出 ---------------- */

handle('db:objects', async () => {
  const r = isLive() ? await db.listObjects() : demo.listObjects()
  return ok({ ...r, mode: mode() })
})

handle('db:describe', async (schema, table) => {
  if (!schema || !table) return { ok: false, message: '缺少 schema 或表名。' }
  return isLive() ? db.describeTable(schema, table) : demo.describeTable(schema, table)
})

handle('db:query', async (opts) => {
  const o = opts || {}
  if (!o.schema || !o.table) return { ok: false, message: '缺少 schema 或表名。' }
  return isLive() ? db.queryRows(o) : demo.queryRows(o)
})

handle('db:geometry', async (opts) => {
  const o = opts || {}
  return isLive() ? db.rowGeometry(o) : demo.rowGeometry(o)
})

handle('db:export', async (opts) => {
  const o = opts || {}
  const picked = await dialog.showSaveDialog(mainWindow, {
    title: '导出当前查询结果为 CSV',
    defaultPath: path.join(app.getPath('documents'), defaultCsvName(o.schema, o.table)),
    filters: [{ name: 'CSV 文件', extensions: ['csv'] }]
  })
  if (picked.canceled || !picked.filePath) return ok({ canceled: true })
  const filePath = picked.filePath
  if (isLive()) return db.exportCsv(o, filePath)
  // 演示模式：把演示数据真写成 CSV，功能完整但不连库
  try {
    const meta = demo.describeTable(o.schema, o.table)
    if (!meta.ok) return meta
    const rows = demo.exportRows(o)
    const names = meta.columns.map((c) => c.column_name)
    const lines = [names.map(csvCell).join(',')].concat(rows.map((r) => names.map((n) => csvCell(r[n])).join(',')))
    fs.writeFileSync(filePath, '\uFEFF' + lines.join('\r\n') + '\r\n', 'utf8')
    return ok({ path: filePath, rows: rows.length, bytes: fs.statSync(filePath).size, mode: 'demo' })
  } catch (err) {
    return fail(err, '导出 CSV')
  }
})

/* ---------------- 文件选择 ---------------- */

handle('file:pick', async () => {
  const r = await dialog.showOpenDialog(mainWindow, {
    title: '选择待入库的数据文件',
    properties: ['openFile'],
    filters: [
      { name: 'CSV / GeoJSON', extensions: ['csv', 'geojson', 'json', 'txt'] },
      { name: '全部文件', extensions: ['*'] }
    ]
  })
  if (r.canceled || !r.filePaths.length) return ok({ canceled: true })
  return ok({ path: r.filePaths[0], name: path.basename(r.filePaths[0]), size: fs.statSync(r.filePaths[0]).size })
})

handle('file:save', async (defaultName) => {
  const r = await dialog.showSaveDialog(mainWindow, {
    title: '保存文件', defaultPath: path.join(app.getPath('documents'), defaultName || 'report.txt'),
    filters: [{ name: '文本文件', extensions: ['txt', 'csv', 'md'] }]
  })
  if (r.canceled || !r.filePath) return ok({ canceled: true })
  return ok({ path: r.filePath })
})

handle('file:open', async (filePath) => {
  if (!filePath) return { ok: false, message: '路径为空' }
  const err = await shell.openPath(filePath)
  if (err) return { ok: false, message: err }
  return ok()
})

/* ---------------- 入库与任务 ---------------- */

handle('ingest:preview', async (input) => ingest.preview(input || {}))

handle('ingest:run', async (input) => ingest.run(input || {}, (p) => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('ingest:progress', p)
}))

handle('ingest:rerun', async (id) => ingest.rerunFailed(id))
handle('task:list', async () => ingest.list())
handle('task:clear', async () => ingest.clear())

// 供冒烟测试脚本取得窗口，产品运行不依赖此导出
module.exports = { getMainWindow: () => mainWindow, getDb: () => db }
