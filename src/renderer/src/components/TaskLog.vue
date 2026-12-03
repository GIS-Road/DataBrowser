<script setup>
import { state, A } from '../store.js'

defineProps({ active: Boolean })

function statusBadge(s) {
  if (s === 'success') return { cls: 'ok', text: '成功' }
  if (s === 'partial') return { cls: 'warn', text: '部分成功' }
  return { cls: 'err', text: '失败' }
}
function fmt(t) { return t ? String(t).replace('T', ' ').slice(0, 19) : '—' }
function toggle(id) { state.expandedTask = state.expandedTask === id ? null : id }
</script>

<template>
  <section class="view" :class="{ active }">
    <div class="pane">
      <div class="flexrow" style="justify-content:space-between;margin-bottom:12px">
        <h3 style="margin:0">任务与日志 <span class="small" style="font-weight:400">（{{ state.tasks.length }} 条，本机留存最近 100 条）</span></h3>
        <span>
          <button class="btn sm" @click="A.loadTasks()">刷新</button>
          <button class="btn sm danger" :disabled="!state.tasks.length" @click="A.clearTasks()">清空日志</button>
        </span>
      </div>

      <div v-if="!state.tasks.length" class="empty">
        <div class="big">还没有入库任务</div>
        在「入库向导」里选文件、预检、执行后，任务会留在这里。
      </div>

      <template v-else>
        <table class="plain">
          <tr>
            <th style="width:180px">任务</th><th style="width:180px">目标表</th><th style="width:80px">模式</th>
            <th style="width:90px">结果</th><th style="width:90px">写入 / 跳过</th><th style="width:140px">完成时间</th><th style="width:170px">操作</th>
          </tr>
          <template v-for="t in state.tasks" :key="t.id">
            <tr>
              <td class="mono small" :title="t.id">{{ t.title }}</td>
              <td class="mono">{{ t.schema }}.{{ t.table }}</td>
              <td><span class="badge" :class="t.mode === 'demo' ? 'warn' : 'geom'">{{ t.mode === 'demo' ? '演示' : '真实' }}</span></td>
              <td><span class="badge" :class="statusBadge(t.status).cls">{{ statusBadge(t.status).text }}</span></td>
              <td>{{ t.inserted }} / {{ t.skipped }}</td>
              <td class="small">{{ fmt(t.finishedAt) }}</td>
              <td>
                <button class="btn sm" @click="toggle(t.id)">{{ state.expandedTask === t.id ? '收起明细' : '查看报告' }}</button>
                <button v-if="t.failedRows && t.failedRows.length && t.mode === 'live'" class="btn sm" @click="A.rerunTask(t.id)">重跑失败行</button>
              </td>
            </tr>
            <tr v-if="state.expandedTask === t.id">
              <td colspan="7" style="background:#FAFDFF">
                <div style="line-height:1.9">
                  <b>任务 ID</b> <span class="mono">{{ t.id }}</span> ·
                  <b>源文件</b> {{ t.fileName }} ({{ t.format }}) ·
                  <b>坐标系</b> {{ t.sourceSrid }} → {{ t.targetSrid }}<br>
                  <b>结果</b> {{ t.message }}
                  <span v-if="t.hint" class="small">（{{ t.hint }}）</span><br>
                  <span v-if="t.rerunAt" class="small">已于 {{ fmt(t.rerunAt) }} 重跑，补写 {{ t.rerunInserted || 0 }} 行</span>
                </div>
                <div v-if="t.mapping && t.mapping.length" style="margin-top:9px">
                  <b>字段映射快照：</b>
                  <span v-for="(m, i) in t.mapping" :key="i" class="badge geom" style="margin-top:4px">
                    {{ m.source }} → {{ m.target || '（忽略）' }}{{ m.enabled ? '' : ' [未启用]' }}
                  </span>
                </div>
                <div v-if="t.failedRows && t.failedRows.length" style="margin-top:10px">
                  <b>失败行明细（{{ t.failedRows.length }} 行）</b>
                  <table class="plain" style="margin-top:6px">
                    <tr><th style="width:70px">行号</th><th style="width:260px">原因</th><th>源数据</th></tr>
                    <tr v-for="(f, i) in t.failedRows.slice(0, 50)" :key="i">
                      <td>{{ f.row }}</td>
                      <td class="small">{{ f.reason }}</td>
                      <td class="mono small">{{ f.source ? JSON.stringify(f.source).slice(0, 160) : '（无快照）' }}</td>
                    </tr>
                  </table>
                </div>
              </td>
            </tr>
          </template>
        </table>

        <div class="note">
          所有写操作留痕：任务 ID、源文件、字段映射快照、坐标系、成功 / 跳过行数与失败行明细都写进本机日志，
          便于事后追溯。演示模式的任务只走流程、不写数据库，也不能重跑。
        </div>
      </template>
    </div>
  </section>
</template>
