<script setup>
import { computed } from 'vue'
import { state, currentTab } from '../store.js'

defineProps({ active: Boolean })

const info = computed(() => state.schemaInfo)
const geomNames = computed(() => new Set((info.value && info.value.geomColumns ? info.value.geomColumns : []).map((g) => g.column_name)))
const title = computed(() => currentTab.value ? currentTab.value.schema + '.' + currentTab.value.table : '未打开表')
function typeOf(c) {
  const t = String(c.udt_name || c.data_type || '')
  if (c.character_maximum_length) return `varchar(${c.character_maximum_length})`
  if (c.numeric_precision && /numeric/.test(t)) return `numeric(${c.numeric_precision},${c.numeric_scale || 0})`
  return t
}
function keyOf(c) {
  if (info.value && info.value.primaryKey === c.column_name) return '主键 btree'
  if (geomNames.value.has(c.column_name)) return '空间索引 gist'
  const idx = (info.value && info.value.indexes || []).find((x) => (x.columns || '').includes(c.column_name))
  return idx ? idx.method + ' 索引' : '—'
}
</script>

<template>
  <section class="view" :class="{ active }">
    <div class="pane">
      <h3>表结构 · {{ title }}（只读）</h3>

      <div v-if="!info" class="empty">请先打开一张表。</div>
      <template v-else>
        <table class="plain">
          <tr><th style="width:150px">字段</th><th style="width:150px">类型</th><th style="width:60px">可空</th><th style="width:130px">默认值</th><th style="width:120px">键 / 索引</th><th>说明</th></tr>
          <tr v-for="c in info.columns" :key="c.column_name">
            <td class="mono">{{ c.column_name }}</td>
            <td class="mono">{{ typeOf(c) }}</td>
            <td>{{ c.is_nullable === 'NO' ? '否' : '是' }}</td>
            <td class="mono small">{{ c.column_default || '—' }}</td>
            <td>{{ keyOf(c) }}</td>
            <td class="small">{{ geomNames.has(c.column_name) ? '几何列 · 网格只显示 WKT 摘要' : '—' }}</td>
          </tr>
        </table>

        <h3 class="sub">索引</h3>
        <table class="plain">
          <tr><th style="width:220px">索引名</th><th style="width:90px">方法</th><th style="width:180px">字段</th><th>说明</th></tr>
          <tr v-for="x in info.indexes" :key="x.indexname">
            <td class="mono">{{ x.indexname }}</td><td>{{ x.method }}</td>
            <td class="mono">{{ x.columns }}</td><td class="small">{{ x.note }}</td>
          </tr>
          <tr v-if="!info.indexes || !info.indexes.length"><td colspan="4" class="small">无索引</td></tr>
        </table>

        <h3 class="sub">几何列元数据</h3>
        <table class="plain" v-if="info.geomColumns && info.geomColumns.length">
          <tr><th>列名</th><th>几何类型</th><th>SRID</th><th>维度</th></tr>
          <tr v-for="g in info.geomColumns" :key="g.column_name">
            <td class="mono">{{ g.column_name }}</td><td>{{ g.type }}</td>
            <td>{{ g.srid }}</td><td>{{ g.coord_dimension || 2 }}</td>
          </tr>
        </table>
        <div v-else class="note">该表没有几何列，或未启用 PostGIS 扩展。</div>

        <div class="note">
          元数据取自 <code>information_schema.columns</code> / <code>pg_indexes</code> / <code>geometry_columns</code>；
          SRID 由 <code>ST_SRID(geom)</code> 校验。v0.1 表结构只读，不提供 DDL 修改与删行。
        </div>
      </template>
    </div>
  </section>
</template>
