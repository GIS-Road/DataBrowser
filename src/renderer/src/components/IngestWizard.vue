<script setup>
import { computed, watch } from 'vue'
import { state, currentTab, A } from '../store.js'

defineProps({ active: Boolean })

const g = state.ingest
const stepLabels = ['1 选择文件', '2 坐标系', '3 字段映射与预检', '4 执行入库']
const schemas = computed(() => [...new Set((state.objects.tables || []).map((t) => t.schema))])
const tables = computed(() => (state.objects.tables || []).filter((t) => t.schema === g.schema))
const pre = computed(() => g.preview)
const errorRows = computed(() => (pre.value && pre.value.errorRows) || [])
const writable = computed(() => pre.value ? pre.value.totalRows - errorRows.value.length : 0)

watch(() => g.table, (name) => {
  const t = (state.objects.tables || []).find((x) => x.schema === g.schema && x.name === name)
  if (t && t.srid) g.targetSrid = t.srid
})
watch(() => state.view, (v) => {
  if (v === 'ingest' && currentTab.value && !g.table) {
    g.schema = currentTab.value.schema
    g.table = currentTab.value.table
  }
})

function fmtSize(n) {
  if (!n) return '—'
  return n > 1024 * 1024 ? (n / 1024 / 1024).toFixed(2) + ' MB' : (n / 1024).toFixed(1) + ' KB'
}
function statusText() {
  if (g.result && !g.result.ok) return '执行失败'
  if (g.result && g.result.ok) return '完成'
  if (g.running) return '事务写入中'
  return '等待执行'
}
</script>

<template>
  <section class="view" :class="{ active }">
    <div class="pane">
      <h3>入库向导 · 文件 → PostGIS</h3>
      <div class="steps">
        <div v-for="(s, i) in stepLabels" :key="i" class="step"
             :class="{ active: g.step === i, done: g.step > i }" style="cursor:pointer"
             @click="A.gotoStep(i)">{{ s }}</div>
      </div>

      <div class="ingest-step">
        <!-- 第 1 步 -->
        <template v-if="g.step === 0">
          <div class="filebox">
            <div style="flex:1">
              <div class="fn">{{ g.fileName || '尚未选择文件' }}</div>
              <div class="fm">
                {{ g.fileName ? fmtSize(g.fileSize) + ' · ' + g.filePath : '支持 CSV / GeoJSON（FeatureCollection）；Shapefile 需 GDAL，留到 v0.3' }}
              </div>
            </div>
            <button class="btn primary" @click="A.pickIngestFile()">浏览…</button>
          </div>

          <div class="form" style="margin-bottom:12px">
            <label>目标 Schema</label>
            <select v-model="g.schema" @change="g.table = ''">
              <option v-for="s in schemas" :key="s" :value="s">{{ s }}</option>
            </select>
            <label>目标表</label>
            <select v-model="g.table">
              <option value="">请选择…</option>
              <option v-for="t in tables" :key="t.name" :value="t.name">{{ t.name }}{{ t.srid ? ' · SRID ' + t.srid : '' }}</option>
            </select>
            <div class="full">
              目标表需已存在。工具只写入，不会建表、改表或删行；所有写入在单个事务中完成，失败整体回滚。
            </div>
          </div>
          <div class="note">
            当前模式：<b>{{ state.mode === 'demo' ? '演示数据' : '真实连接' }}</b>。
            {{ state.mode === 'demo'
              ? '演示模式下会完整走完解析、预检与进度流程，但不会写入任何数据库。'
              : '将向 ' + (state.connection ? state.connection.database : '') + ' 写入数据，请确认目标表选择无误。' }}
          </div>
        </template>

        <!-- 第 2 步 -->
        <template v-else-if="g.step === 1">
          <table class="plain">
            <tr><th style="width:190px">项目</th><th style="width:210px">值</th><th>处理</th></tr>
            <tr>
              <td>源文件坐标系</td>
              <td><input type="number" v-model.number="g.sourceSrid" min="0" style="max-width:150px"></td>
              <td class="small">常见：4490 CGCS2000 / 4326 WGS84 / 3857 Web 墨卡托</td>
            </tr>
            <tr>
              <td>目标表 SRID</td>
              <td><input type="number" v-model.number="g.targetSrid" min="0" style="max-width:150px"></td>
              <td class="small">默认读取 geometry_columns 里的 SRID</td>
            </tr>
            <tr>
              <td>坐标变换</td>
              <td>{{ Number(g.sourceSrid) === Number(g.targetSrid) ? '无需转换' : 'ST_Transform' }}</td>
              <td class="small">{{ Number(g.sourceSrid) === Number(g.targetSrid) ? '源与目标一致' : '写入时逐要素执行 ST_Transform（需要 PostGIS 支持对应坐标系）' }}</td>
            </tr>
            <tr>
              <td>目标几何列</td>
              <td>
                <select v-model="g.geomTarget">
                  <option value="">（自动识别）</option>
                  <option v-for="c in (pre ? pre.columns.filter(x => x.geometry) : [])" :key="c.name" :value="c.name">{{ c.name }}</option>
                </select>
              </td>
              <td class="small">CSV 里识别到 WKT 列、GeoJSON 里的 geometry 会自动映射到该列</td>
            </tr>
          </table>
          <div class="note warn">
            坐标系只在此处显式声明，业务代码里不写死任何偏移量。若源坐标系未知，请先确认再入库——
            GCJ-02 / BD-09 与 CGCS2000 混用会造成上百米级偏移。
          </div>
        </template>

        <!-- 第 3 步 -->
        <template v-else-if="g.step === 2">
          <div v-if="g.previewing" class="note">正在解析源文件并生成预检报告…</div>
          <template v-else-if="pre">
            <div class="card">
              <div class="kv2">
                <div class="stat"><div class="n">{{ pre.totalRows }}</div><div class="l">源文件行数</div></div>
                <div class="stat"><div class="n" style="color:#2E7D32">{{ writable }}</div><div class="l">预计写入</div></div>
                <div class="stat"><div class="n" style="color:#C0392B">{{ errorRows.length }}</div><div class="l">阻断问题行</div></div>
                <div class="stat"><div class="n" style="color:#B26A00">{{ pre.emptyCells }}</div><div class="l">空单元格</div></div>
              </div>
            </div>

            <h3>字段映射 <span class="small" style="font-weight:400">（同名自动匹配，可手工改）</span></h3>
            <table class="plain">
              <tr><th style="width:35px">写入</th><th style="width:180px">源字段</th><th style="width:220px">目标字段</th><th>目标类型</th></tr>
              <tr v-for="(m, i) in g.mapping" :key="i">
                <td style="text-align:center"><input type="checkbox" v-model="m.enabled"></td>
                <td class="mono">{{ m.source }}</td>
                <td>
                  <select v-model="m.target">
                    <option value="">（忽略）</option>
                    <option v-for="c in pre.columns" :key="c.name" :value="c.name">{{ c.name }}</option>
                  </select>
                </td>
                <td class="mono small">{{ (pre.columns.find(c => c.name === m.target) || {}).type || '—' }}</td>
              </tr>
              <tr v-if="!g.mapping.length"><td colspan="4" class="small">没有可映射的属性字段</td></tr>
            </table>

            <h3 class="sub">预检报告 <span class="small" style="font-weight:400">（共 {{ pre.issueTotal }} 条，最多显示 200 条）</span></h3>
            <div v-if="!pre.issues.length" class="note">全部通过，没有发现阻断问题。</div>
            <table class="plain" v-else>
              <tr><th style="width:70px">行号</th><th style="width:150px">字段</th><th style="width:70px">级别</th><th>说明</th></tr>
              <tr v-for="(x, i) in pre.issues" :key="i">
                <td>{{ x.row }}</td><td class="mono">{{ x.column }}</td>
                <td><span class="badge" :class="x.level === 'error' ? 'err' : 'warn'">{{ x.level === 'error' ? '阻断' : '提醒' }}</span></td>
                <td>{{ x.reason }}</td>
              </tr>
            </table>

            <h3 class="sub">数据样本（前 5 行）</h3>
            <div style="overflow:auto">
              <table class="plain">
                <tr><th v-for="h in pre.headers" :key="h">{{ h }}</th></tr>
                <tr v-for="(s, i) in pre.sample" :key="i">
                  <td v-for="h in pre.headers" :key="h" class="mono small">{{ s[h] == null ? 'NULL' : String(s[h]).slice(0, 40) }}</td>
                </tr>
              </table>
            </div>
            <div class="note">
              预检先告诉你哪几行会炸，再让你点执行。标记为「阻断」的行会被跳过并写进任务日志，可单独重跑；
              「提醒」不阻断写入。{{ pre.mode === 'demo' ? '当前为演示模式，不会写库。' : '' }}
            </div>
          </template>
          <div v-else class="empty">点「下一步」或「重新预检」生成报告。</div>
        </template>

        <!-- 第 4 步 -->
        <template v-else>
          <div class="note" :class="state.mode === 'demo' ? 'warn' : ''">
            单事务写入 · 进度可取消（关闭窗口会中断）· 失败整体回滚 · 完成后生成任务日志<br>
            目标：<b>{{ g.schema }}.{{ g.table }}</b> ·
            预计写入 <b>{{ writable }}</b> 行 ·
            跳过 <b>{{ errorRows.length }}</b> 行 ·
            {{ state.mode === 'demo' ? '演示模式，不写库' : '真实写入' }}
          </div>
          <div style="color:#6B7C90;line-height:1.8;margin-top:6px">{{ statusText() }}</div>
          <div class="progress"><i :style="{ width: g.progress + '%' }"></i></div>
          <div class="small" style="margin-bottom:12px">{{ g.progressText }}</div>
          <div v-if="g.result && g.result.ok && g.result.task" class="card">
            <table class="plain">
              <tr><th style="width:120px">任务 ID</th><td class="mono">{{ g.result.task.id }}</td></tr>
              <tr><th>结果</th><td>{{ g.result.task.message }}</td></tr>
              <tr><th>时间</th><td class="small">{{ g.result.task.finishedAt }}</td></tr>
            </table>
          </div>
          <div v-if="g.result && !g.result.ok" class="note err">
            <b>{{ g.result.title || '执行失败' }}</b><br>{{ g.result.message }}<br>建议：{{ g.result.hint }}
          </div>
        </template>
      </div>

      <div class="flexrow" style="margin-top:14px">
        <button class="btn" :disabled="g.step === 0" @click="A.prevStep()">上一步</button>
        <button class="btn" :disabled="g.step === 3" @click="A.nextStep()">
          {{ g.step === 2 ? '重新预检并继续' : '下一步' }}
        </button>
        <button v-if="g.step === 3" class="btn primary" :disabled="g.running || !pre" @click="A.runIngest()">
          {{ g.running ? '事务执行中…' : '执行入库' }}
        </button>
        <span style="flex:1"></span>
        <button class="btn" @click="A.resetIngest()">重置向导</button>
        <button class="btn" @click="A.setView('tasks')">查看任务日志</button>
      </div>
    </div>
  </section>
</template>
