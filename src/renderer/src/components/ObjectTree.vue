<script setup>
import { computed } from 'vue'
import { state, currentTab, A } from '../store.js'

const grouped = computed(() => {
  const k = state.treeSearch.trim().toLowerCase()
  const list = (state.objects.tables || []).filter((t) =>
    !k || (t.schema + '.' + t.name).toLowerCase().includes(k) || (t.geomType || '').toLowerCase().includes(k))
  const m = new Map()
  list.forEach((t) => { if (!m.has(t.schema)) m.set(t.schema, []); m.get(t.schema).push(t) })
  return [...m.entries()].map(([schema, tables]) => ({ schema, tables }))
})

const views = computed(() => (state.objects.views || []).filter((v) =>
  !state.treeSearch.trim() || v.name.toLowerCase().includes(state.treeSearch.trim().toLowerCase())))

function geomTag(t) {
  const g = String(t.geomType || '').toUpperCase()
  if (g.includes('POINT')) return '点'
  if (g.includes('LINE')) return '线'
  if (g.includes('POLYGON')) return '面'
  return t.kind === 'view' ? '视图' : '属性'
}
function isActive(t) {
  return currentTab.value && currentTab.value.schema === t.schema && currentTab.value.table === t.name
}
</script>

<template>
  <aside class="sidebar">
    <div class="side-head">
      <span>对象浏览器</span>
      <small>{{ state.connections.length }} 个连接 · {{ (state.objects.tables || []).length }} 张表</small>
    </div>
    <input v-model="state.treeSearch" class="side-search" placeholder="搜索表名 / 几何类型…">

    <div class="tree">
      <div class="tnode" @click="state.treeOpen.conns = !state.treeOpen.conns">
        <span class="caret">{{ state.treeOpen.conns ? '▾' : '▸' }}</span>
        <span class="ico">◈</span><span>连接</span>
        <span class="tag off">{{ state.connections.length }}</span>
      </div>
      <div v-if="state.treeOpen.conns" class="tgroup">
        <div v-for="c in state.connections" :key="c.id" class="tnode" :class="{ active: c.id === state.activeConnId }"
             @dblclick="A.activateConn(c.id)">
          <span class="caret"></span>
          <span class="dot" :class="{ on: c.id === state.activeConnId }"></span>
          <span :title="c.host + ':' + c.port + '/' + c.database" style="overflow:hidden;text-overflow:ellipsis">{{ c.name }}</span>
          <span v-if="c.id === state.activeConnId" class="tag on">已连接</span>
          <span v-else class="acts">
            <button title="连接" @click.stop="A.activateConn(c.id)">连接</button>
            <button title="编辑" @click.stop="A.openConnDialog(c)">编辑</button>
            <button class="del" title="删除" @click.stop="A.removeConn(c.id)">删</button>
          </span>
        </div>
        <div v-if="!state.connections.length" class="tnode muted" @click="A.openConnDialog()">
          <span class="caret"></span><span class="ico">＋</span><span>还没有连接，点此新建</span>
        </div>
      </div>

      <div class="tnode" style="margin-top:6px" @click="state.treeOpen.tables = !state.treeOpen.tables">
        <span class="caret">{{ state.treeOpen.tables ? '▾' : '▸' }}</span>
        <span class="ico">▤</span><span>表</span>
        <span class="tag off">{{ (state.objects.tables || []).length }}</span>
      </div>
      <div v-if="state.treeOpen.tables" class="tgroup">
        <div v-for="g in grouped" :key="g.schema">
          <div class="tnode muted" style="cursor:default">
            <span class="caret"></span><span class="ico">▪</span><span>{{ g.schema }}</span>
          </div>
          <div class="tgroup" style="padding-left:10px">
            <div v-for="t in g.tables" :key="t.schema + '.' + t.name" class="tnode table"
                 :class="{ active: isActive(t) }" :title="t.schema + '.' + t.name + (t.srid ? ' · SRID ' + t.srid : '')"
                 @click="A.openTable(t.schema, t.name)" @dblclick="A.openTable(t.schema, t.name)">
              <span class="caret"></span><span class="ico">≡</span>
              <span style="overflow:hidden;text-overflow:ellipsis">{{ t.name }}</span>
              <span class="tag">{{ geomTag(t) }}</span>
            </div>
          </div>
        </div>
        <div v-if="!grouped.length" class="tnode muted"><span class="caret"></span><span>没有匹配的表</span></div>
      </div>

      <div class="tnode" style="margin-top:6px" @click="state.treeOpen.views = !state.treeOpen.views">
        <span class="caret">{{ state.treeOpen.views ? '▾' : '▸' }}</span>
        <span class="ico">◇</span><span>视图 / 几何列</span>
        <span class="tag off">{{ views.length }}</span>
      </div>
      <div v-if="state.treeOpen.views" class="tgroup">
        <div v-for="v in views" :key="v.name" class="tnode muted" style="cursor:default">
          <span class="caret"></span><span class="ico">◇</span>
          <span style="overflow:hidden;text-overflow:ellipsis" :title="v.name">{{ v.name }}</span>
          <span v-if="v.srid" class="tag">{{ v.srid }}</span>
        </div>
        <div v-if="!views.length" class="tnode muted"><span class="caret"></span><span>无</span></div>
      </div>
    </div>

    <div class="side-foot">
      <b>{{ state.mode === 'demo' ? '演示数据模式' : '真实连接' }}</b> ·
      {{ state.objects.hasPostgis ? '已检测到 PostGIS' : '未检测到 PostGIS' }}<br>
      {{ state.mode === 'demo' ? '数据均为本地样例，入库不会写库' : '双击连接切换，单击表打开为 Tab' }}
    </div>
  </aside>
</template>
