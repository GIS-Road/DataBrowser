<script setup>
import { computed } from 'vue'
import { state, currentTab } from '../store.js'

const geomNames = computed(() => new Set((state.grid.geomColumns || []).map((g) => g.column_name || 'geom')))
const plainCols = computed(() => state.grid.columns.filter((c) => !c.isGeometry && !geomNames.value.has(c.column_name)))
const rowNo = computed(() => state.selected ? state.grid.offset + state.selected.index + 1 : 0)
const detail = computed(() => state.geomDetail && !state.geomDetail.loading ? state.geomDetail : null)
</script>

<template>
  <aside class="inspector" :class="{ collapsed: !state.inspectorOpen }">
    <div class="insp-head">
      <span>行检查器</span>
      <button title="收起" @click="state.inspectorOpen = false">×</button>
    </div>
    <div class="insp-body">
      <div v-if="!state.selected" class="empty">
        <div class="big">行检查器</div>
        点击数据网格中的任意一行<br>查看字段详情与完整 WKT
      </div>

      <template v-else>
        <div class="small" style="margin-bottom:8px">
          第 {{ rowNo }} 行 · {{ currentTab ? currentTab.schema + '.' + currentTab.table : '' }}
        </div>
        <div v-for="c in plainCols" :key="c.column_name" class="kv">
          <span class="k">{{ c.column_name }}</span>
          <span class="v">{{ state.selected.row[c.column_name] == null ? 'NULL' : state.selected.row[c.column_name] }}</span>
        </div>

        <div v-if="state.geomDetail && state.geomDetail.loading" class="insp-tip">正在读取完整几何…</div>
        <div v-else-if="state.geomDetail && state.geomDetail.error" class="note err">{{ state.geomDetail.error }}</div>

        <template v-else-if="detail">
          <div style="margin-top:14px">
            <span class="badge geom">{{ detail.geomType || 'GEOMETRY' }}</span>
            <span class="badge srid">SRID {{ detail.srid || '—' }}</span>
            <span class="badge" :class="detail.valid ? 'ok' : 'err'">{{ detail.valid ? '几何有效' : '几何无效' }}</span>
          </div>
          <div class="wktbox">{{ detail.wkt || '（空几何）' }}</div>
          <div class="insp-tip">
            顶点 {{ detail.points || 0 }} 个 · WKT {{ detail.lengthChars || 0 }} 字符<br>
            网格中只渲染 72 字符摘要，完整几何在此按需查询，避免长文本拖慢滚动。
          </div>
        </template>
        <div v-else class="insp-tip" style="margin-top:12px">当前表没有几何列。</div>
      </template>
    </div>
  </aside>
</template>
