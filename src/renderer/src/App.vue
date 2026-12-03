<script setup>
import { ref, onMounted, computed } from 'vue'
import { state, currentTab, A } from './store.js'
import TitleBar from './components/TitleBar.vue'
import ObjectTree from './components/ObjectTree.vue'
import DataView from './components/DataView.vue'
import SchemaView from './components/SchemaView.vue'
import Inspector from './components/Inspector.vue'
import IngestWizard from './components/IngestWizard.vue'
import TaskLog from './components/TaskLog.vue'
import ConnectionDialog from './components/ConnectionDialog.vue'
import OpenTableDialog from './components/OpenTableDialog.vue'

const about = ref(false)
onMounted(() => A.init())

const connText = computed(() => state.mode === 'live' && state.connection
  ? `${state.connection.name} · ${state.connection.database} · ${state.connection.schema}`
  : '演示数据 · 未连接数据库')
const sridText = computed(() => {
  const g = state.grid.geomColumns[0]
  return g && g.srid ? 'SRID ' + g.srid : '无几何列'
})
const rowsText = computed(() => `已加载 ${state.grid.rows.length} / ${state.grid.total} 行${state.mode === 'demo' ? '（演示）' : ''}`)
</script>

<template>
  <div class="app">
    <TitleBar />

    <div class="menubar">
      <span @click="A.openConnDialog()">连接</span>
      <span @click="A.openTableDialog()">表</span>
      <span @click="A.setView('ingest')">入库</span>
      <span @click="A.refreshGrid()">工具</span>
      <span @click="about = true">帮助</span>
      <span class="right">仅支持 PostgreSQL / PostGIS · Electron {{ state.appInfo.electron || '—' }}</span>
    </div>

    <div class="toolbar">
      <button class="btn primary" @click="A.openConnDialog()">＋ 新建连接</button>
      <button class="btn" @click="A.openTableDialog()">打开表</button>
      <span class="sep"></span>
      <button class="btn" :disabled="!currentTab" @click="A.refreshGrid()">刷新</button>
      <button class="btn" :disabled="state.view !== 'data'" @click="state.colMenuOpen = !state.colMenuOpen">列显隐</button>
      <button class="btn" :disabled="!currentTab" @click="A.exportCsv()">导出 CSV</button>
      <span class="sep"></span>
      <button class="btn" @click="A.setView('ingest')">入库向导</button>
      <button class="btn" @click="A.setView('tasks')">任务日志</button>
      <button v-if="state.mode === 'live'" class="btn danger" @click="A.deactivate()">断开连接</button>
      <span class="sp"></span>
      <span class="readonly" :class="{ live: state.mode === 'live' }">{{ connText }}</span>
      <button class="btn" @click="state.inspectorOpen = !state.inspectorOpen">检查器</button>
    </div>

    <div class="body">
      <ObjectTree />

      <main class="workarea">
        <div class="tabs">
          <div v-for="t in state.tabs" :key="t.id" class="tab"
               :class="{ active: state.activeTabId === t.id && state.view !== 'ingest' && state.view !== 'tasks' }"
               @click="A.switchTab(t.id)">
            <span class="nm">{{ t.schema }}.{{ t.table }}</span>
            <span class="x" @click.stop="A.closeTab(t.id)">×</span>
          </div>
          <span class="sp"></span>
          <div class="segment">
            <button :class="{ active: state.view === 'data' }" @click="A.setView('data')">数据浏览</button>
            <button :class="{ active: state.view === 'schema' }" @click="A.setView('schema')">表结构</button>
            <button :class="{ active: state.view === 'ingest' }" @click="A.setView('ingest')">入库向导</button>
            <button :class="{ active: state.view === 'tasks' }" @click="A.setView('tasks')">任务日志</button>
          </div>
        </div>

        <div class="views">
          <DataView :active="state.view === 'data'" />
          <SchemaView :active="state.view === 'schema'" />
          <IngestWizard :active="state.view === 'ingest'" />
          <TaskLog :active="state.view === 'tasks'" />
        </div>
      </main>

      <Inspector />
    </div>

    <div class="statusbar">
      <span>
        <span :class="state.mode === 'live' ? 'dotok' : 'dotoff'"></span>
        <span>{{ connText }}</span>
      </span>
      <span>{{ currentTab ? currentTab.schema + '.' + currentTab.table : '未打开表' }}</span>
      <span>{{ sridText }}</span>
      <span>{{ rowsText }}</span>
      <span class="sp"></span>
      <span>{{ state.status.busy ? '处理中…' : state.status.message }}</span>
      <span>v{{ state.appInfo.version || '0.1.0' }}</span>
    </div>

    <ConnectionDialog v-if="state.dialogs.conn" />
    <OpenTableDialog v-if="state.dialogs.table" />

    <div v-if="about" class="overlay" @click.self="about = false">
      <div class="modal">
        <div class="modal-head"><span>关于 · PG 数据入库管理工具</span><button @click="about = false">×</button></div>
        <div class="modal-body">
          <h3 style="margin:0 0 10px;color:#0C447C;font-size:14px">PG 数据入库管理工具 · v{{ state.appInfo.version }}</h3>
          <div class="note">
            这是给「GIS 数据入库」链路做的窄工具，不是 pgAdmin 的替代品。<br>
            只做：连接 → 选表 → 浏览复核 → 受控入库 → 结果日志。<br>
            不做：多数据库、SQL IDE、ER 图、权限管理、在线地图渲染、DDL 改表。
          </div>
          <table class="plain">
            <tr><th>项</th><th>说明</th></tr>
            <tr><td>渲染进程</td><td>Vue3 + Vite，contextIsolation 开启、nodeIntegration 关闭</td></tr>
            <tr><td>主进程</td><td>pg 连接池，全部 IO 与写操作在此完成</td></tr>
            <tr><td>密码</td><td>Electron safeStorage（Windows 底层 DPAPI）加密保存，绝不写明文</td></tr>
            <tr><td>几何列</td><td>网格只显示 72 字符 WKT 摘要，完整几何在点行时单独查询</td></tr>
            <tr><td>分页</td><td>服务端 LIMIT / OFFSET，默认每页 200 行</td></tr>
            <tr><td>配置目录</td><td class="mono">{{ state.appInfo.userData }}</td></tr>
          </table>
          <div class="note warn">
            快捷键：Ctrl+Shift+I 或 F12 打开开发者工具。<br>
            当前模式：{{ state.mode === 'demo' ? '演示数据（未连接数据库，入库不会写入任何库）' : '真实连接' }}。
          </div>
        </div>
        <div class="modal-foot"><button class="btn" @click="about = false">关闭</button></div>
      </div>
    </div>

    <div v-if="state.toast.show" class="toast" :class="state.toast.type">{{ state.toast.text }}</div>
  </div>
</template>
