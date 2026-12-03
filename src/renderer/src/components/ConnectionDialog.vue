<script setup>
import { ref, computed } from 'vue'
import { state, A } from '../store.js'

const testResult = ref(null)
const testing = ref(false)
const saving = ref(false)
const form = computed(() => state.editingConn || {})

async function doTest() {
  testing.value = true
  testResult.value = null
  const r = await A.testConn({ ...form.value })
  testing.value = false
  testResult.value = r
}
async function save(activate) {
  saving.value = true
  await A.saveConn({ ...form.value }, activate)
  saving.value = false
}
function close() { A.closeConnDialog() }
</script>

<template>
  <div class="overlay" @click.self="close">
    <div class="modal">
      <div class="modal-head">
        <span>{{ form.id ? '编辑连接' : '新建 PostgreSQL 连接' }}</span>
        <button @click="close">×</button>
      </div>

      <div class="modal-body">
        <div class="form" v-if="state.editingConn">
          <label>连接名称</label><input v-model="form.name" placeholder="例如：本地 PostGIS">
          <div class="row2">
            <label>主机</label><input v-model="form.host" placeholder="127.0.0.1">
            <label>端口</label><input v-model.number="form.port" type="number" min="1" max="65535">
          </div>
          <div class="row2">
            <label>数据库</label><input v-model="form.database" placeholder="postgres">
            <label>用户名</label><input v-model="form.user" placeholder="postgres">
          </div>
          <label>密码</label>
          <input v-model="form.password" type="password" :placeholder="form.id ? '留空则沿用已保存的密码' : '本机加密保存'">
          <div class="row2">
            <label>SSL 模式</label>
            <select v-model="form.ssl">
              <option value="prefer">Prefer（先明文，失败自动升级 SSL）</option>
              <option value="disable">Disable（不加密）</option>
              <option value="require">Require（强制 SSL，忽略证书校验）</option>
            </select>
            <label>默认 Schema</label><input v-model="form.schema" placeholder="public">
          </div>
          <div class="full">
            密码{{ state.encryptionAvailable
              ? '经 Electron safeStorage（Windows 底层 DPAPI，绑定当前用户）加密后存于本机配置，绝不写明文。'
              : '加密能力不可用，将不写入磁盘，仅在本次会话内存中保留；下次连接需重新输入。' }}
            连接失败会按主机不可达 / 端口拒绝 / 认证失败 / 库不存在 / 未装 PostGIS 分类给出建议。
          </div>
        </div>

        <div v-if="testResult" class="testbar" :class="testResult.ok ? (testResult.hasPostgis ? 'ok' : 'warn') : 'err'">
          <template v-if="testResult.ok">
            <b>连接成功</b> · {{ testResult.serverVersion }}<br>
            库 {{ testResult.database }} · 用户 {{ testResult.user }} · 可用 schema {{ (testResult.schemas || []).length }} 个<br>
            <span v-if="testResult.hasPostgis">已检测到 PostGIS {{ testResult.postgisVersion }}</span>
            <span v-else>未检测到 PostGIS 扩展：纯属性表可正常浏览，几何列功能不可用。由库管理员执行 CREATE EXTENSION postgis; 后重试。</span>
          </template>
          <template v-else>
            <b>{{ testResult.title || '连接失败' }}</b><br>
            {{ testResult.message }}<br>
            <span>建议：{{ testResult.hint }}</span>
          </template>
        </div>

        <div class="connlist" v-if="state.connections.length">
          <div v-for="c in state.connections" :key="c.id" class="connrow">
            <span class="dot" :class="{ on: c.id === state.activeConnId }"></span>
            <span class="nm">{{ c.name }}</span>
            <span class="meta">{{ c.user }}@{{ c.host }}:{{ c.port }}/{{ c.database }}</span>
            <button v-if="c.id !== state.activeConnId" @click="A.activateConn(c.id)">连接</button>
            <button @click="A.openConnDialog(c)">编辑</button>
            <button class="del" @click="A.removeConn(c.id)">删除</button>
          </div>
        </div>
      </div>

      <div class="modal-foot">
        <span class="left">{{ testing ? '正在测试连接…' : (saving ? '正在保存…' : '') }}</span>
        <button class="btn" :disabled="testing" @click="doTest">测试连接</button>
        <span style="flex:1"></span>
        <button class="btn" @click="close">取消</button>
        <button class="btn" :disabled="saving" @click="save(false)">仅保存</button>
        <button class="btn primary" :disabled="saving" @click="save(true)">保存并连接</button>
      </div>
    </div>
  </div>
</template>
