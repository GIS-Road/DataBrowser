import { reactive, computed } from 'vue'
import api from './api.js'

export const state = reactive({
  ready: false,
  appInfo: {},
  mode: 'demo',
  connection: null,
  activeConnId: null,
  connections: [],
  encryptionAvailable: true,
  maximized: false,

  objects: { schemas: [], tables: [], views: [], hasPostgis: false },
  treeSearch: '',
  treeOpen: { conns: true, tables: true, views: false },

  dialogs: { conn: false, table: false },
  editingConn: null,

  tabs: [],
  activeTabId: null,
  view: 'data', // data | schema | ingest | tasks

  grid: {
    columns: [], geomColumns: [], rows: [], total: 0, offset: 0, limit: 200,
    primaryKey: null, whereMode: 'none', elapsedMs: 0, loading: false, error: null
  },
  whereInput: '',
  whereApplied: '',
  visibleCols: {},
  colMenuOpen: false,
  selected: null,
  inspectorOpen: false,
  geomDetail: null,

  schemaInfo: null,
  tasks: [],
  expandedTask: null,

  ingest: {
    step: 0,
    filePath: '', fileName: '', fileSize: 0,
    schema: 'public', table: '',
    sourceSrid: 4490, targetSrid: 4490, geomTarget: '',
    mapping: [], preview: null, previewing: false,
    running: false, progress: 0, progressText: '等待执行', result: null
  },

  status: { message: '就绪', busy: false },
  toast: { show: false, text: '', type: 'info' }
})

export const currentTab = computed(() => state.tabs.find((t) => t.id === state.activeTabId) || null)
export const visibleColumns = computed(() => state.grid.columns.filter((c) => state.visibleCols[c.column_name] !== false))
export const pageCount = computed(() => Math.max(1, Math.ceil(state.grid.total / state.grid.limit)))
export const pageIndex = computed(() => Math.floor(state.grid.offset / state.grid.limit))

let toastTimer = null
export function toast(text, type = 'info') {
  state.toast = { show: true, text: String(text || ''), type }
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { state.toast.show = false }, 3000)
}

function errorText(r) {
  if (!r) return '未知错误'
  return [r.title, r.message, r.hint].filter(Boolean).join(' · ')
}

export const A = {
  async init() {
    try {
      state.appInfo = await api.appInfo()
      api.onWindowState((s) => { state.maximized = Boolean(s.maximized) })
      api.onIngestProgress((p) => {
        state.ingest.progress = Number(p.percent) || 0
        state.ingest.progressText = p.message || ''
      })
      const m = await api.isMax()
      if (m.ok) state.maximized = Boolean(m.maximized)
      await A.loadConnections()
      await A.loadObjects()
      await A.loadTasks()
      const first = state.objects.tables.find((t) => t.kind === 'table') || state.objects.tables[0]
      if (first) await A.openTable(first.schema, first.name)
      state.ready = true
    } catch (err) {
      state.ready = true
      toast('初始化失败：' + err.message, 'err')
    }
  },

  async loadConnections() {
    const r = await api.connList()
    if (!r.ok) return toast(errorText(r), 'err')
    state.connections = r.items || []
    state.activeConnId = r.activeId || null
    state.mode = r.mode || 'demo'
    state.connection = r.connection || null
    state.encryptionAvailable = r.encryptionAvailable !== false
  },

  async loadObjects() {
    state.status.busy = true
    const r = await api.objects()
    state.status.busy = false
    if (!r.ok) { toast(errorText(r), 'err'); return }
    state.objects = {
      schemas: r.schemas || [], tables: r.tables || [], views: r.views || [], hasPostgis: Boolean(r.hasPostgis)
    }
    state.mode = r.mode || state.mode
    state.status.message = state.mode === 'demo'
      ? '演示数据模式 · 未连接数据库'
      : '已连接 ' + (state.connection ? state.connection.database : '')
  },

  async loadTasks() {
    const r = await api.taskList()
    if (r.ok) state.tasks = r.items || []
  },

  async openTable(schema, table) {
    const id = schema + '.' + table
    if (!state.tabs.some((t) => t.id === id)) {
      const meta = state.objects.tables.find((t) => t.schema === schema && t.name === table)
      state.tabs.push({ id, schema, table, label: table, geomType: meta && meta.geomType, srid: meta && meta.srid })
    }
    state.activeTabId = id
    state.view = 'data'
    state.whereInput = ''
    state.whereApplied = ''
    state.grid.offset = 0
    state.grid.error = null
    state.selected = null
    state.geomDetail = null
    state.visibleCols = {}
    state.colMenuOpen = false
    await Promise.all([A.refreshGrid(), A.loadSchema()])
  },

  closeTab(id) {
    const i = state.tabs.findIndex((t) => t.id === id)
    if (i < 0) return
    state.tabs.splice(i, 1)
    if (state.activeTabId === id) {
      const next = state.tabs[Math.min(i, state.tabs.length - 1)]
      state.activeTabId = next ? next.id : null
      if (next) {
        A.refreshGrid()
        A.loadSchema()
      }
    }
  },

  switchTab(id) {
    if (state.activeTabId === id) return
    state.activeTabId = id
    state.grid.offset = 0
    state.whereInput = ''
    state.whereApplied = ''
    state.selected = null
    state.geomDetail = null
    state.visibleCols = {}
    A.refreshGrid()
    A.loadSchema()
  },

  setView(v) {
    state.view = v
    if (v === 'tasks') A.loadTasks()
    if (v === 'ingest' && currentTab.value) {
      state.ingest.schema = currentTab.value.schema
      state.ingest.table = currentTab.value.table
    }
  },

  async refreshGrid() {
    const tab = currentTab.value
    if (!tab) return
    state.grid.loading = true
    state.grid.error = null
    let r
    try {
      r = await api.query({
        schema: tab.schema, table: tab.table,
        limit: state.grid.limit, offset: state.grid.offset,
        where: state.whereApplied
      })
    } catch (err) {
      r = { ok: false, message: err.message }
    }
    state.grid.loading = false
    if (!r.ok) {
      state.grid.error = r
      state.grid.rows = []
      state.grid.total = 0
      state.status.message = '查询失败'
      return
    }
    state.grid.columns = r.columns || []
    state.grid.geomColumns = r.geomColumns || []
    state.grid.rows = r.rows || []
    state.grid.total = Number(r.total) || 0
    state.grid.primaryKey = r.primaryKey
    state.grid.whereMode = r.whereMode
    state.grid.elapsedMs = r.elapsedMs || 0
    state.grid.columns.forEach((c) => {
      if (state.visibleCols[c.column_name] === undefined) state.visibleCols[c.column_name] = true
    })
    state.status.message = `返回 ${state.grid.rows.length} 行 / 共 ${state.grid.total} 行 · ${state.grid.elapsedMs} ms`
  },

  applyWhere() {
    state.whereApplied = state.whereInput.trim()
    state.grid.offset = 0
    A.refreshGrid()
  },
  clearWhere() {
    state.whereInput = ''
    state.whereApplied = ''
    state.grid.offset = 0
    A.refreshGrid()
  },
  goPage(n) {
    const max = pageCount.value - 1
    const p = Math.max(0, Math.min(max, n))
    state.grid.offset = p * state.grid.limit
    A.refreshGrid()
  },
  setPageSize(n) {
    state.grid.limit = Number(n) || 200
    state.grid.offset = 0
    A.refreshGrid()
  },
  toggleCol(name) {
    state.visibleCols[name] = state.visibleCols[name] === false
  },

  async selectRow(row, index) {
    state.selected = { row, index }
    state.inspectorOpen = true
    const g = state.grid.geomColumns[0]
    if (!g) { state.geomDetail = null; return }
    const tab = currentTab.value
    if (!tab) return
    state.geomDetail = { loading: true }
    const r = await api.geometry({
      schema: tab.schema, table: tab.table,
      ctid: row.__ctid, geomColumn: g.column_name || 'geom',
      keyColumn: state.grid.primaryKey,
      keyValue: state.grid.primaryKey ? row[state.grid.primaryKey] : null
    })
    state.geomDetail = r.ok ? { ...r, loading: false } : { error: errorText(r), loading: false }
  },

  async loadSchema() {
    const tab = currentTab.value
    if (!tab) { state.schemaInfo = null; return }
    const r = await api.describe(tab.schema, tab.table)
    state.schemaInfo = r.ok ? r : null
  },

  async exportCsv() {
    const tab = currentTab.value
    if (!tab) return toast('请先打开一张表', 'err')
    const r = await api.exportCsv({ schema: tab.schema, table: tab.table, where: state.whereApplied })
    if (r.canceled) return
    if (!r.ok) return toast(errorText(r), 'err')
    toast(`已导出 ${r.rows} 行到 ${r.path}`, 'ok')
    state.status.message = '导出完成：' + r.path
  },

  /* ---- 连接 ---- */
  openConnDialog(edit) {
    state.editingConn = edit ? { ...edit, password: '' } : {
      id: '', name: '本地 PostGIS', host: '127.0.0.1', port: 5432,
      database: 'postgres', user: 'postgres', password: '', ssl: 'prefer', schema: 'public'
    }
    state.dialogs.conn = true
  },
  closeConnDialog() { state.dialogs.conn = false },
  async testConn(form) { return api.connTest({ ...form }) },
  async saveConn(form, activate) {
    const r = await api.connSave({ ...form })
    if (!r.ok) { toast(errorText(r), 'err'); return r }
    toast('连接「' + r.item.name + '」已保存', 'ok')
    await A.loadConnections()
    if (activate) await A.activateConn(r.item.id)
    state.dialogs.conn = false
    return r
  },
  async activateConn(id) {
    state.status.busy = true
    const r = await api.connActivate(id)
    state.status.busy = false
    if (!r.ok) { toast(errorText(r), 'err'); return r }
    await A.loadConnections()
    await A.loadObjects()
    state.tabs = []
    state.activeTabId = null
    const first = state.objects.tables.find((t) => t.kind === 'table') || state.objects.tables[0]
    if (first) await A.openTable(first.schema, first.name)
    toast('已连接 ' + (r.connection ? r.connection.database : ''), 'ok')
    return r
  },
  async removeConn(id) {
    if (!window.confirm('确定删除这个连接配置吗？此操作只删除本机保存的配置，不会影响数据库。')) return
    const r = await api.connRemove(id)
    if (!r.ok) return toast(errorText(r), 'err')
    await A.loadConnections()
    if (state.mode === 'demo') await A.loadObjects()
    toast('连接配置已删除', 'ok')
  },
  async deactivate() {
    await api.connDeactivate()
    await A.loadConnections()
    await A.loadObjects()
    state.tabs = []
    state.activeTabId = null
    const first = state.objects.tables[0]
    if (first) await A.openTable(first.schema, first.name)
    toast('已切回演示数据模式', 'ok')
  },

  openTableDialog() { state.dialogs.table = true },
  closeTableDialog() { state.dialogs.table = false },

  /* ---- 入库向导 ---- */
  async pickIngestFile() {
    const r = await api.pickFile()
    if (r.canceled || !r.ok) return
    state.ingest.filePath = r.path
    state.ingest.fileName = r.name
    state.ingest.fileSize = r.size
    state.ingest.preview = null
    state.ingest.result = null
    toast('已选择文件：' + r.name)
  },
  async runPreview() {
    const g = state.ingest
    if (!g.filePath) return toast('请先选择数据文件', 'err')
    if (!g.table) return toast('请选择目标表', 'err')
    g.previewing = true
    const r = await api.ingestPreview({
      filePath: g.filePath, schema: g.schema, table: g.table,
      sourceSrid: Number(g.sourceSrid), targetSrid: Number(g.targetSrid),
      geomTarget: g.geomTarget, mapping: g.mapping
    })
    g.previewing = false
    if (!r.ok) { toast(errorText(r), 'err'); return }
    g.preview = r
    g.mapping = r.mapping || []
    g.geomTarget = r.geomTarget || ''
    g.sourceSrid = r.sourceSrid
    g.targetSrid = r.targetSrid
    toast(`预检完成：${r.totalRows} 行，${r.errorRows ? r.errorRows.length : 0} 行存在阻断问题`, 'ok')
  },
  nextStep() {
    const g = state.ingest
    if (g.step === 0 && !g.filePath) return toast('请先选择数据文件', 'err')
    if (g.step === 2) return A.runPreview().then(() => { if (g.preview) g.step = 3 })
    g.step = Math.min(3, g.step + 1)
    if (g.step === 2) A.runPreview()
  },
  prevStep() { state.ingest.step = Math.max(0, state.ingest.step - 1) },
  gotoStep(n) { state.ingest.step = Math.max(0, Math.min(3, n)) },
  async runIngest() {
    const g = state.ingest
    if (!g.preview) return toast('请先完成预检', 'err')
    if (state.mode === 'live' && !window.confirm(
      `即将向 ${g.schema}.${g.table} 写入数据。\n` +
      `预计写入 ${g.preview.totalRows - (g.preview.errorRows || []).length} 行，单事务执行，失败将整体回滚。\n\n确认继续？`
    )) return
    g.running = true
    g.progress = 0
    g.progressText = '正在准备事务…'
    const r = await api.ingestRun({
      filePath: g.filePath, schema: g.schema, table: g.table,
      sourceSrid: Number(g.sourceSrid), targetSrid: Number(g.targetSrid),
      geomTarget: g.geomTarget, mapping: g.mapping
    })
    g.running = false
    g.progress = r.ok ? 100 : 0
    g.result = r
    g.progressText = r.ok ? (r.task ? r.task.message : '完成') : errorText(r)
    await A.loadTasks()
    if (r.ok) { toast(r.task && r.task.message, 'ok'); A.refreshGrid() }
    else toast(errorText(r), 'err')
    return r
  },
  resetIngest() {
    Object.assign(state.ingest, {
      step: 0, filePath: '', fileName: '', fileSize: 0,
      sourceSrid: 4490, targetSrid: 4490, geomTarget: '',
      mapping: [], preview: null, running: false,
      progress: 0, progressText: '等待执行', result: null
    })
  },

  async rerunTask(id) {
    const r = await api.ingestRerun(id)
    if (!r.ok) return toast(errorText(r), 'err')
    toast(r.message, 'ok')
    await A.loadTasks()
    A.refreshGrid()
  },
  async clearTasks() {
    if (!window.confirm('确定清空全部任务日志吗？此操作不可撤销。')) return
    await api.taskClear()
    await A.loadTasks()
    toast('任务日志已清空', 'ok')
  },

  async openPath(p) {
    const r = await api.openPath(p)
    if (!r.ok) toast(r.message || '打开失败', 'err')
  },

  minimize() { api.minimize() },
  maximize() { api.maximize() },
  close() { api.close() }
}
