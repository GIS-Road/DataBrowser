<script setup>
import { computed } from 'vue'
import { state, currentTab, visibleColumns, pageCount, pageIndex, A } from '../store.js'

defineProps({ active: Boolean })

const NUMERIC = /^(int2|int4|int8|numeric|float4|float8|smallint|integer|bigint|real|double precision)$/i
const geomNames = computed(() => new Set((state.grid.geomColumns || []).map((g) => g.column_name || 'geom')))
const geomMeta = computed(() => state.grid.geomColumns[0] || null)
const isNum = (c) => NUMERIC.test(String(c.udt_name || c.data_type || ''))
const isGeom = (c) => Boolean(c.isGeometry) || geomNames.value.has(c.column_name)
const cell = (row, c) => { const v = row[c.column_name]; return v == null ? null : String(v) }
const gType = () => String((geomMeta.value && geomMeta.value.type) || 'GEOMETRY').replace(/^ST_/i, '').toUpperCase()
const gSrid = () => (geomMeta.value && geomMeta.value.srid) || 0

const pageButtons = computed(() => {
  const total = pageCount.value
  const cur = pageIndex.value
  let start = Math.max(0, cur - 2)
  let end = Math.min(total, start + 5)
  start = Math.max(0, end - 5)
  const out = []
  for (let i = start; i < end; i++) out.push(i)
  return out
})
const tableLabel = computed(() => currentTab.value ? currentTab.value.schema + '.' + currentTab.value.table : '未打开表')
</script>

<template>
  <section class="view" :class="{ active }">
    <div class="filterbar">
      <span style="color:#0C447C;font-weight:500">{{ tableLabel }}</span>
      <span class="sep"></span>
      <span>WHERE</span>
      <input v-model="state.whereInput" class="where"
             placeholder="直接输关键字做全字段模糊搜索；或 gid > 1000 AND land_use = 耕地"
             @keydown.enter="A.applyWhere()">
      <button class="btn" :disabled="!currentTab" @click="A.applyWhere()">查询</button>
      <button class="btn" :disabled="!currentTab" @click="A.clearWhere()">清除</button>
      <select :value="state.grid.limit" @change="A.setPageSize($event.target.value)">
        <option :value="50">50 行/页</option>
        <option :value="100">100 行/页</option>
        <option :value="200">200 行/页</option>
        <option :value="500">500 行/页</option>
      </select>
      <span class="hint" :title="'只支持 字段 运算符 值，用 AND / OR 连接；值全部参数化，禁止子查询与括号'">
        服务端分页 · {{ state.grid.whereMode === 'keyword' ? '全字段模糊' : (state.grid.whereMode === 'structured' ? '安全条件' : '无过滤') }}
      </span>
    </div>

    <div v-if="state.grid.error" class="errbox">
      <b>{{ state.grid.error.title || '查询失败' }}</b>
      {{ state.grid.error.message }}
      <br><span>建议：{{ state.grid.error.hint || '检查 WHERE 条件是否为字段 运算符 值的安全写法。' }}</span>
    </div>

    <div class="gridwrap" @click="state.colMenuOpen = false">
      <div v-if="!currentTab" class="empty">
        <div class="big">还没有打开任何表</div>
        点工具栏「打开表」，或在左侧对象树里单击表名。<br>
        没有配置数据库时，会自动进入演示数据模式。
      </div>

      <table v-else class="grid">
        <thead>
          <tr>
            <th class="rn">#</th>
            <th v-for="c in visibleColumns" :key="c.column_name">{{ c.column_name }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(row, i) in state.grid.rows" :key="row.__ctid || i"
              :class="{ sel: state.selected && state.selected.index === i }"
              @click="A.selectRow(row, i)">
            <td class="rn">{{ state.grid.offset + i + 1 }}</td>
            <td v-for="c in visibleColumns" :key="c.column_name"
                :class="{ num: isNum(c), null: cell(row, c) === null }"
                :title="cell(row, c) === null ? 'NULL' : (isGeom(c) ? '几何列只显示摘要，完整 WKT 见右侧检查器' : cell(row, c))">
              <template v-if="isGeom(c) && cell(row, c) !== null">
                <span class="badge geom">{{ gType() }}</span>
                <span v-if="gSrid()" class="badge srid">SRID {{ gSrid() }}</span>
                <span class="wkt">{{ cell(row, c).slice(0, 40) }}{{ cell(row, c).length > 40 ? '…' : '' }}</span>
              </template>
              <template v-else>{{ cell(row, c) === null ? 'NULL' : cell(row, c) }}</template>
            </td>
          </tr>
          <tr v-if="!state.grid.rows.length">
            <td :colspan="visibleColumns.length + 1" style="text-align:center;padding:34px;color:#6B7C90">
              {{ state.grid.loading ? '正在加载…' : '没有匹配的数据。换个关键字，或点「清除」。' }}
            </td>
          </tr>
        </tbody>
      </table>

      <div v-if="state.colMenuOpen" class="colmenu" @click.stop>
        <div class="head">显示的列（{{ visibleColumns.length }} / {{ state.grid.columns.length }}）</div>
        <label v-for="c in state.grid.columns" :key="c.column_name">
          <input type="checkbox" :checked="state.visibleCols[c.column_name] !== false"
                 @change="A.toggleCol(c.column_name)">
          {{ c.column_name }}
        </label>
      </div>

      <div v-if="state.grid.loading" class="loading"><span class="spinner"></span>正在从数据库读取数据…</div>
    </div>

    <div class="pager">
      <span>
        共 {{ state.grid.total }} 行{{ state.mode === 'demo' ? '（演示数据）' : '' }} ·
        第 {{ pageIndex + 1 }} / {{ pageCount }} 页 ·
        耗时 {{ state.grid.elapsedMs }} ms
      </span>
      <span class="pg">
        <button class="pgbtn" :disabled="pageIndex === 0" @click="A.goPage(0)">«</button>
        <button class="pgbtn" :disabled="pageIndex === 0" @click="A.goPage(pageIndex - 1)">‹</button>
        <button v-for="p in pageButtons" :key="p" class="pgbtn" :class="{ cur: p === pageIndex }" @click="A.goPage(p)">{{ p + 1 }}</button>
        <button class="pgbtn" :disabled="pageIndex >= pageCount - 1" @click="A.goPage(pageIndex + 1)">›</button>
        <button class="pgbtn" :disabled="pageIndex >= pageCount - 1" @click="A.goPage(pageCount - 1)">»</button>
      </span>
    </div>
  </section>
</template>
