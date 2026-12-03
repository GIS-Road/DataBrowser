'use strict'

/**
 * 连接配置持久化。
 * 密码绝不落明文：优先用 Electron safeStorage（Windows 底层即 DPAPI，绑定当前用户），
 * 加密不可用时干脆不存密码，只在本次会话内存里保留，下次连接要求用户重新输入。
 */
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { app, safeStorage } = require('electron')
const { fail } = require('./errors.cjs')

const FILE = 'connections.json'
const VOLATILE = new Map() // id -> 仅内存保存的密码（加密不可用时的降级）

function cfgPath() {
  return path.join(app.getPath('userData'), FILE)
}

function readStore() {
  try {
    const raw = fs.readFileSync(cfgPath(), 'utf8')
    const data = JSON.parse(raw)
    if (data && Array.isArray(data.items)) return data
  } catch (err) {
    if (err.code !== 'ENOENT') console.warn('[connections] 配置读取失败：', err.message)
  }
  return { version: 1, items: [] }
}

function writeStore(data) {
  const target = cfgPath()
  fs.mkdirSync(path.dirname(target), { recursive: true })
  const tmp = target + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 })
  fs.renameSync(tmp, target)
}

function encrypt(password) {
  if (!password) return { secret: '', ephemeral: false }
  if (safeStorage.isEncryptionAvailable()) {
    return { secret: safeStorage.encryptString(String(password)).toString('base64'), ephemeral: false }
  }
  return { secret: '', ephemeral: true }
}

function decrypt(item) {
  if (item && item.secret) {
    try {
      return safeStorage.decryptString(Buffer.from(item.secret, 'base64'))
    } catch (err) {
      console.warn('[connections] 密码解密失败（可能换了 Windows 账号）：', err.message)
      return ''
    }
  }
  return VOLATILE.get(item && item.id) || ''
}

function publicItem(item) {
  return {
    id: item.id,
    name: item.name,
    host: item.host,
    port: item.port,
    database: item.database,
    user: item.user,
    ssl: item.ssl,
    schema: item.schema,
    createdAt: item.createdAt,
    hasPassword: Boolean(item.secret || VOLATILE.has(item.id)),
    passwordVolatile: VOLATILE.has(item.id)
  }
}

function list() {
  const store = readStore()
  return { ok: true, items: store.items.map(publicItem), encryptionAvailable: safeStorage.isEncryptionAvailable() }
}

function save(input) {
  try {
    const store = readStore()
    const id = input.id || crypto.randomUUID()
    const enc = encrypt(input.password)
    const previous = store.items.find((x) => x.id === id)
    // 编辑时未改密码 → 沿用旧密文
    let secret = enc.secret
    if (!input.password && previous) secret = previous.secret || ''
    if (enc.ephemeral && input.password) VOLATILE.set(id, input.password)
    else if (!input.password) VOLATILE.delete(id)

    const item = {
      id,
      name: String(input.name || '未命名连接').trim(),
      host: String(input.host || '127.0.0.1').trim(),
      port: Number(input.port) || 5432,
      database: String(input.database || 'postgres').trim(),
      user: String(input.user || 'postgres').trim(),
      ssl: String(input.ssl || 'prefer').toLowerCase(),
      schema: String(input.schema || 'public').trim(),
      secret,
      createdAt: previous ? previous.createdAt : new Date().toISOString()
    }
    if (previous) store.items[store.items.indexOf(previous)] = item
    else store.items.push(item)
    writeStore(store)
    return { ok: true, item: publicItem(item) }
  } catch (err) {
    return fail(err, '保存连接配置')
  }
}

function remove(id) {
  try {
    const store = readStore()
    store.items = store.items.filter((x) => x.id !== id)
    VOLATILE.delete(id)
    writeStore(store)
    return { ok: true }
  } catch (err) {
    return fail(err, '删除连接')
  }
}

/** 返回含明文密码的连接配置，仅在主进程内使用，绝不通过 IPC 回传。 */
function resolve(id) {
  const store = readStore()
  const item = store.items.find((x) => x.id === id)
  if (!item) return null
  return {
    id: item.id,
    name: item.name,
    host: item.host,
    port: item.port,
    database: item.database,
    user: item.user,
    password: decrypt(item),
    ssl: item.ssl,
    schema: item.schema
  }
}

module.exports = { list, save, remove, resolve, publicItem }
