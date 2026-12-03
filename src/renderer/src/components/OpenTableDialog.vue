<script setup>
import { ref, computed, onMounted } from 'vue'
import { state, A } from '../store.js'

const search = ref('')
const selected = ref('')
const input = ref(null)

const list = computed(() => {
  const k = search.value.trim().toLowerCase()
  return (state.objects.tables || []).filter((t) =>
    !k || (t.schema + '.' + t.name).toLowerCase().includes(k))
})
function key(t) { return t.schema + '.' + t.name }
function open(t) {
  if (!t) return
  A.closeTableDialog()
  A.openTable(t.schema, t.name)
}
function confirm() {
  const t = list.value.find((x) => key(x) === selected.value)
  if (t) open(t)
}
function geomTag(t) {
  const g = String(t.geomType || '').toUpperCase()
  if (g.includes('POINT')) return '点'
  if (g.includes('LINE')) return '线'
  if (g.includes('POLYGON')) return '面'
  return t.kind === 'view' ? '视图' : '属性'
}
onMounted(() => { if (input.value) input.value.focus() })
</script>

<template>
  <div class="overlay" @click.self="A.closeTableDialog()">
    <div class="modal" style="width:470px">
      <div class="modal-head">
        <span>打开表 · {{ state.mode === 'demo' ? '演示数据' : (state.connection ? state.connection.database : '') }}</span>
        <button @click="A.closeTableDialog()">×</button>
      </div>
      <div class="modal-body">
        <input ref="input" v-model="search" class="side-search"
               style="margin:0 0 10px;width:100%;height:29px" placeholder="搜索表名…" @keydown.enter="confirm">
        <div class="tablelist">
          <div v-for="t in list" :key="key(t)" class="trow" :class="{ sel: key(t) === selected }"
               @click="selected = key(t)" @dblclick="open(t)">
            <span class="nm">{{ t.name }}</span>
            <span class="sc">{{ t.schema }}{{ t.srid ? ' · SRID ' + t.srid : '' }}</span>
            <span class="tg"><span class="badge geom">{{ geomTag(t) }}</span></span>
          </div>
          <div v-if="!list.length" class="empty">没有匹配的表</div>
        </div>
        <div style="margin-top:10px" class="small">双击表名直接打开；打开后以 Tab 形式加入工作区。</div>
      </div>
      <div class="modal-foot">
        <span class="left">共 {{ list.length }} 个对象</span>
        <button class="btn" @click="A.closeTableDialog()">取消</button>
        <button class="btn primary" :disabled="!selected" @click="confirm">打开选中表</button>
      </div>
    </div>
  </div>
</template>
