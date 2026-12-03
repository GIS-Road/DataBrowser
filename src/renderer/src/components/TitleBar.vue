<script setup>
import { state, A } from '../store.js'
</script>

<template>
  <div class="titlebar">
    <span class="logo"></span>
    <span>PG 数据入库管理工具</span>
    <span class="demo" :class="{ live: state.mode === 'live' }">
      {{ state.mode === 'demo'
        ? '演示数据 · 未连接数据库'
        : (state.connection ? state.connection.name + ' · ' + state.connection.database : '已连接') }}
    </span>
    <span class="sp"></span>
    <span class="ver">v{{ state.appInfo.version || '0.1.0' }}</span>
    <button class="winbtn" title="最小化" @click="A.minimize()">—</button>
    <button class="winbtn" title="最大化 / 还原" @click="A.maximize()">{{ state.maximized ? '❐' : '□' }}</button>
    <button class="winbtn close" title="关闭" @click="A.close()">×</button>
  </div>
</template>
