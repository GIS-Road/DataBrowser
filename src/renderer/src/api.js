/* 渲染层唯一的数据出入口。所有方法都来自 preload 的 contextBridge 白名单。 */
const b = window.pgIngest

if (!b) {
  throw new Error('preload 未加载：请确认 BrowserWindow 的 webPreferences.preload 配置正确。')
}

function call(name) {
  return (...args) => {
    if (typeof b[name] !== 'function') return Promise.resolve({ ok: false, message: '主进程未提供方法：' + name })
    return b[name](...args)
  }
}

export default {
  appInfo: call('appInfo'),
  minimize: call('winMinimize'),
  maximize: call('winMaximize'),
  close: call('winClose'),
  isMax: call('winIsmax'),

  connList: call('connList'),
  connTest: call('connTest'),
  connSave: call('connSave'),
  connRemove: call('connRemove'),
  connActivate: call('connActivate'),
  connDeactivate: call('connDeactivate'),

  objects: call('dbObjects'),
  describe: call('dbDescribe'),
  query: call('dbQuery'),
  geometry: call('dbGeometry'),
  exportCsv: call('dbExport'),

  pickFile: call('filePick'),
  saveFile: call('fileSave'),
  openPath: call('fileOpen'),

  ingestPreview: call('ingestPreview'),
  ingestRun: call('ingestRun'),
  ingestRerun: call('ingestRerun'),
  taskList: call('taskList'),
  taskClear: call('taskClear'),

  onIngestProgress: (cb) => b.onIngestProgress(cb),
  onWindowState: (cb) => b.onWindowState(cb)
}
