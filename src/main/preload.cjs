'use strict'

/**
 * 唯一对外通道：contextBridge 暴露白名单 invoke 方法。
 * 不暴露 ipcRenderer / send / on，也不暴露任何 Node 能力。
 */
const { contextBridge, ipcRenderer } = require('electron')

const CHANNELS = [
  'app:info',
  'win:minimize', 'win:maximize', 'win:close', 'win:ismax',
  'conn:list', 'conn:test', 'conn:save', 'conn:remove', 'conn:activate', 'conn:deactivate',
  'db:objects', 'db:describe', 'db:query', 'db:geometry', 'db:export',
  'file:pick', 'file:save', 'file:open',
  'ingest:preview', 'ingest:run', 'ingest:rerun',
  'task:list', 'task:clear'
]

function camel(ch) {
  return ch.replace(/:(.)/g, (_, c) => c.toUpperCase())
}

const api = {}
CHANNELS.forEach((ch) => {
  api[camel(ch)] = (...args) => ipcRenderer.invoke(ch, ...args)
})

// 入库进度：单向主进程 → 渲染进程，渲染层只能订阅，不能反向发任意事件。
api.onIngestProgress = (callback) => {
  if (typeof callback !== 'function') return () => {}
  const listener = (_event, payload) => callback(payload)
  ipcRenderer.on('ingest:progress', listener)
  return () => ipcRenderer.removeListener('ingest:progress', listener)
}
api.onWindowState = (callback) => {
  if (typeof callback !== 'function') return () => {}
  const listener = (_event, payload) => callback(payload)
  ipcRenderer.on('win:state', listener)
  return () => ipcRenderer.removeListener('win:state', listener)
}

contextBridge.exposeInMainWorld('pgIngest', Object.freeze(api))
