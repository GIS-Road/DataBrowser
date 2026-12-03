'use strict'

/**
 * PostgreSQL / PostGIS 数据服务（只运行在主进程）。
 * 原则：渲染进程永远拿不到连接串与密码，也永远不直接执行 SQL。
 */
const fs = require('node:fs')
const { Pool, Client } = require('pg')
const { fail } = require('./errors.cjs')
const S = require('./sql.cjs')

function sslOption(mode) {
  if (mode === 'require') return { rejectUnauthorized: false }
  if (mode === 'disable') return false
  return false // prefer：先明文试，失败再自动升级到 SSL
}

function baseConfig(config, ssl) {
  return {
    host: config.host,
    port: Number(config.port) || 5432,
    database: config.database,
    user: config.user,
    password: config.password || '',
    ssl,
    connectionTimeoutMillis: 8000,
    query_timeout: 20000,
    statement_timeout: 20000,
    options: '-c statement_timeout=20000',
    max: 5,
    idleTimeoutMillis: 30000,
    application_name: 'pg-ingest-studio'
  }
}

/** prefer 模式下：明文连不上且错误疑似 SSL/hba 要求时，再试一次 SSL。 */
async function testConnect(config) {
  const modes = config.ssl === 'prefer' ? [false, { rejectUnauthorized: false }] : [sslOption(config.ssl)]
  let lastErr = null
  for (let i = 0; i < modes.length; i++) {
    const client = new Client({ ...baseConfig(config, modes[i]), max: undefined, idleTimeoutMillis: undefined })
    try {
      await client.connect()
      return { client, ssl: modes[i] }
    } catch (err) {
      lastErr = err
      try { await client.end() } catch (_) { /* ignore */ }
      const retryable = /no pg_hba.conf entry|SSL required|server does not support SSL|ssl/i.test(String(err.message || ''))
      if (i < modes.length - 1 && retryable) continue
      break
    }
  }
  throw lastErr || new Error('无法建立连接')
}

function csvCell(value) {
  if (value == null) return ''
  const s = String(value)
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
}

class DbService {
  constructor() {
    this.pool = null
    this.config = null
    this.ssl = false
    this.hasPostgis = false
    this.serverVersion = ''
    this.schema = 'public'
  }

  get live() { return Boolean(this.pool) }

  async close() {
    if (this.pool) {
      const p = this.pool
      this.pool = null
      try { await p.end() } catch (_) { /* ignore */ }
    }
    this.config = null
    this.hasPostgis = false
    this.serverVersion = ''
  }

  /** 测试连接：版本、PostGIS、可用 schema 一次拿全，随后立即关闭。 */
  async test(config) {
    let conn = null
    try {
      conn = await testConnect(config)
      const client = conn.client
      const v = await client.query('SELECT version() AS version, current_database() AS db, current_user AS usr')
      let postgisVersion = null
      try {
        const ext = await client.query("SELECT extversion FROM pg_extension WHERE extname = 'postgis'")
        if (ext.rows.length) postgisVersion = ext.rows[0].extversion
      } catch (_) { /* 无 postgis 扩展 */ }
      const schemas = await client.query(
        "SELECT nspname FROM pg_namespace WHERE nspname NOT LIKE 'pg_%' AND nspname <> 'information_schema' ORDER BY 1"
      )
      await client.end()
      const sslUsed = Boolean(conn.ssl)
      conn = null
      const info = v.rows[0] || {}
      return {
        ok: true,
        serverVersion: String(info.version || '').split(',')[0],
        database: info.db,
        user: info.usr,
        hasPostgis: Boolean(postgisVersion),
        postgisVersion,
        schemas: schemas.rows.map((r) => r.nspname),
        sslRequired: sslUsed
      }
    } catch (err) {
      if (conn && conn.client) { try { await conn.client.end() } catch (_) {} }
      return fail(err, '测试连接')
    }
  }

  /** 用已保存的连接建立连接池（不会把密码回传给渲染层）。 */
  async activate(config) {
    await this.close()
    let conn = null
    try {
      conn = await testConnect(config)
      const sslUsed = conn.ssl || false
      const info = await conn.client.query('SELECT version() AS version')
      let postgisVersion = null
      try {
        const ext = await conn.client.query("SELECT extversion FROM pg_extension WHERE extname = 'postgis'")
        if (ext.rows.length) postgisVersion = ext.rows[0].extversion
      } catch (_) { /* ignore */ }
      await conn.client.end()
      conn = null
      this.pool = new Pool(baseConfig(config, sslUsed))
      // 预热并确认池可用
      const probe = await this.pool.query('SELECT 1 AS ok')
      if (!probe.rows.length) throw new Error('连接池探测失败')
      this.config = config
      this.hasPostgis = Boolean(postgisVersion)
      this.postgisVersion = postgisVersion
      this.serverVersion = String(info.rows[0].version || '').split(',')[0]
      this.schema = config.schema || 'public'
      return {
        ok: true,
        name: config.name,
        host: config.host,
        port: config.port,
        database: config.database,
        user: config.user,
        schema: this.schema,
        hasPostgis: this.hasPostgis,
        postgisVersion,
        serverVersion: this.serverVersion
      }
    } catch (err) {
      if (conn && conn.client) { try { await conn.client.end() } catch (_) {} }
      await this.close()
      return fail(err, '打开连接')
    }
  }

  async q(sql, params) {
    if (!this.pool) return { ok: false, code: 'NO_CONNECTION', message: '当前没有活动连接', hint: '请先在「连接」里选中一个已保存的连接。' }
    try {
      return await this.pool.query(sql, params || [])
    } catch (err) {
      const e = new Error(fail(err).message)
      e.pgFail = fail(err)
      throw e
    }
  }

  async listObjects() {
    if (!this.live) return { ok: false, code: 'NO_CONNECTION', message: '当前没有活动连接' }
    try {
      const r = await this.q(`
        SELECT table_schema, table_name,
               CASE WHEN table_type = 'BASE TABLE' THEN 'table' ELSE 'view' END AS kind
        FROM information_schema.tables
        WHERE table_schema NOT IN ('pg_catalog', 'information_schema')
          AND table_schema NOT LIKE 'pg_toast%'
        ORDER BY table_schema, table_name`)
      const tables = r.rows.map((x) => ({
        schema: x.table_schema, name: x.table_name, kind: x.kind,
        geomColumn: null, geomType: null, srid: null
      }))
      let hasPostgis = false
      let geomViews = []
      if (this.hasPostgis) {
        try {
          const g = await this.q(`SELECT f_table_schema, f_table_name, f_geometry_column, type, srid
                                 FROM geometry_columns ORDER BY f_table_schema, f_table_name`)
          const map = new Map()
          g.rows.forEach((x) => {
            map.set(x.f_table_schema + '.' + x.f_table_name, {
              geomColumn: x.f_geometry_column, geomType: x.type, srid: x.srid
            })
          })
          tables.forEach((t) => Object.assign(t, map.get(t.schema + '.' + t.name) || {}))
          hasPostgis = true
          geomViews = g.rows.map((x) => ({
            schema: x.f_table_schema, name: x.f_table_name + '.' + x.f_geometry_column,
            kind: 'geometry', geomType: x.type, srid: x.srid
          }))
        } catch (_) { /* 老版本 PostGIS 无 geometry_columns */ }
      }
      const schemas = [...new Set(tables.map((t) => t.schema))]
      return { ok: true, tables, views: geomViews, schemas, hasPostgis }
    } catch (err) {
      return err.pgFail || fail(err, '读取对象树')
    }
  }

  async describeTable(schema, table) {
    if (!this.live) return { ok: false, code: 'NO_CONNECTION', message: '当前没有活动连接' }
    try {
      const c = await this.q(`SELECT column_name, data_type, udt_name, character_maximum_length,
                                    numeric_precision, numeric_scale, is_nullable, column_default, ordinal_position
                             FROM information_schema.columns
                             WHERE table_schema = $1 AND table_name = $2 ORDER BY ordinal_position`, [schema, table])
      if (!c.rows.length) return { ok: false, code: 'RELATION_MISSING', message: '表不存在：' + schema + '.' + table, hint: '点「刷新」重新读取对象树。' }
      const idx = await this.q('SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = $1 AND tablename = $2 ORDER BY indexname', [schema, table])
      const pk = await this.q(`SELECT kcu.column_name FROM information_schema.table_constraints tc
                               JOIN information_schema.key_column_usage kcu
                                 ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
                               WHERE tc.constraint_type = 'PRIMARY KEY' AND tc.table_schema = $1 AND tc.table_name = $2`, [schema, table])
      let geomColumns = []
      if (this.hasPostgis) {
        try {
          const g = await this.q(`SELECT f_geometry_column, type, srid, coord_dimension
                                 FROM geometry_columns WHERE f_table_schema = $1 AND f_table_name = $2`, [schema, table])
          geomColumns = g.rows.map((x) => ({
            column_name: x.f_geometry_column, type: x.type, srid: x.srid, coord_dimension: x.coord_dimension
          }))
        } catch (_) { /* ignore */ }
      }
      const columns = c.rows.map((x) => ({ ...x, isGeometry: geomColumns.some((g) => g.column_name === x.column_name) || S.isGeometry(x) }))
      const indexes = idx.rows.map((x) => {
        const m = /USING\s+(\w+)\s*\(([^)]*)\)/i.exec(x.indexdef || '')
        return {
          indexname: x.indexname,
          method: m ? m[1] : 'btree',
          columns: m ? m[2].trim() : '',
          note: /UNIQUE/i.test(x.indexdef || '') ? '唯一索引' : (m && m[1] === 'gist' ? '空间索引' : '普通索引')
        }
      })
      return {
        ok: true,
        columns,
        indexes,
        primaryKey: pk.rows.length ? pk.rows[0].column_name : null,
        geomColumns,
        hasPostgis: this.hasPostgis
      }
    } catch (err) {
      return err.pgFail || fail(err, '读取表结构')
    }
  }

  async queryRows(opts) {
    if (!this.live) return { ok: false, code: 'NO_CONNECTION', message: '当前没有活动连接' }
    const started = Date.now()
    try {
      const meta = await this.describeTable(opts.schema, opts.table)
      if (!meta.ok) return meta
      const w = S.compileWhere(opts.where, meta.columns)
      const from = S.qualified(opts.schema, opts.table)
      const whereSql = w.sql ? ' WHERE ' + w.sql : ''
      const limit = Math.min(Math.max(Number(opts.limit) || 200, 1), 1000)
      const offset = Math.max(Number(opts.offset) || 0, 0)
      const expr = meta.columns.map((c) => S.selectExpression(c, 72)).join(', ')
      const order = meta.primaryKey ? ' ORDER BY ' + S.quoteIdent(meta.primaryKey) : ' ORDER BY ctid'
      const params = [...w.params, limit, offset]
      const dataSql = 'SELECT ctid::text AS __ctid, ' + expr + ' FROM ' + from + whereSql + order +
        ' LIMIT $' + (w.params.length + 1) + ' OFFSET $' + (w.params.length + 2)
      const countSql = 'SELECT count(*)::bigint AS n FROM ' + from + whereSql
      const [countRes, dataRes] = await Promise.all([
        this.q(countSql, w.params),
        this.q(dataSql, params)
      ])
      const rows = dataRes.rows.map((r) => {
        const out = {}
        Object.keys(r).forEach((k) => { out[k] = r[k] == null ? null : String(r[k]) })
        return out
      })
      return {
        ok: true,
        columns: meta.columns,
        geomColumns: meta.geomColumns,
        primaryKey: meta.primaryKey,
        rows,
        total: Number(countRes.rows[0].n),
        offset,
        limit,
        whereMode: w.mode,
        elapsedMs: Date.now() - started,
        truncated: false
      }
    } catch (err) {
      if (err.pgFail) return err.pgFail
      if (/不支持|无法解析|字段|几何列|非法|位置不对|未闭合/.test(String(err.message))) {
        return { ok: false, code: 'SQL_ERROR', title: 'WHERE 条件不合法', message: err.message, hint: '示例：land_use = 耕地  或  area_m2 > 10000  或  parcel_code LIKE 530112；直接输入关键字则做全字段模糊搜索。' }
      }
      return fail(err, '查询数据')
    }
  }

  /** 行检查器：单独查完整 WKT，不经过网格。 */
  async rowGeometry(opts) {
    if (!this.live) return { ok: false, code: 'NO_CONNECTION', message: '当前没有活动连接' }
    try {
      const col = S.quoteIdent(opts.geomColumn || 'geom')
      const sql = `SELECT ST_AsText(${col}::geometry) AS wkt,
                          ST_GeometryType(${col}::geometry) AS gtype,
                          ST_SRID(${col}::geometry) AS srid,
                          ST_IsValid(${col}::geometry) AS valid,
                          ST_NPoints(${col}::geometry) AS npoints
                   FROM ${S.qualified(opts.schema, opts.table)}
                   WHERE ctid = $1::tid LIMIT 1`
      const r = await this.q(sql, [opts.ctid])
      if (!r.rows.length) return { ok: false, message: '该行已不存在（可能被其他会话删除）。' }
      const x = r.rows[0]
      return {
        ok: true,
        wkt: x.wkt == null ? null : String(x.wkt),
        geomType: String(x.gtype || '').replace('ST_', '').toUpperCase(),
        srid: Number(x.srid),
        valid: Boolean(x.valid),
        points: Number(x.npoints),
        lengthChars: x.wkt ? String(x.wkt).length : 0
      }
    } catch (err) {
      return err.pgFail || fail(err, '读取完整几何')
    }
  }

  /** 流式分页写 CSV，不把整表读进内存。 */
  async exportCsv(opts, filePath) {
    if (!this.live) return { ok: false, code: 'NO_CONNECTION', message: '当前没有活动连接' }
    try {
      const meta = await this.describeTable(opts.schema, opts.table)
      if (!meta.ok) return meta
      const w = S.compileWhere(opts.where, meta.columns)
      const from = S.qualified(opts.schema, opts.table)
      const whereSql = w.sql ? ' WHERE ' + w.sql : ''
      const expr = meta.columns.map(S.exportExpression).join(', ')
      const order = meta.primaryKey ? ' ORDER BY ' + S.quoteIdent(meta.primaryKey) : ' ORDER BY ctid'
      const names = meta.columns.map((c) => c.column_name)
      const BATCH = 1000
      const stream = fs.createWriteStream(filePath, { encoding: 'utf8' })
      await new Promise((resolve, reject) => {
        stream.on('error', reject)
        stream.write('\uFEFF' + names.map(csvCell).join(',') + '\r\n', () => resolve())
      })
      let offset = 0
      let written = 0
      for (;;) {
        const params = [...w.params, BATCH, offset]
        const sql = 'SELECT ' + expr + ' FROM ' + from + whereSql + order +
          ' LIMIT $' + (w.params.length + 1) + ' OFFSET $' + (w.params.length + 2)
        const r = await this.q(sql, params)
        if (!r.rows.length) break
        const chunk = r.rows.map((row) => names.map((n) => csvCell(row[n])).join(',')).join('\r\n') + '\r\n'
        await new Promise((resolve, reject) => stream.write(chunk, (e) => e ? reject(e) : resolve()))
        written += r.rows.length
        offset += BATCH
        if (r.rows.length < BATCH) break
      }
      await new Promise((resolve, reject) => stream.end((e) => e ? reject(e) : resolve()))
      const stat = fs.statSync(filePath)
      return { ok: true, path: filePath, rows: written, bytes: stat.size }
    } catch (err) {
      return err.pgFail || fail(err, '导出 CSV')
    }
  }
}

module.exports = { DbService, csvCell }
