'use strict'

/**
 * 入库向导：源文件 → 字段映射 → 预检 → 单事务写入 → 任务留痕。
 * 只支持 CSV 与 GeoJSON（Shapefile 需要 GDAL，留给 v0.3）。
 * 所有 SQL 标识符走 sql.cjs 白名单；值一律参数化；写操作全部在单个事务里。
 */
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { app } = require('electron')
const { fail } = require('./errors.cjs')
const S = require('./sql.cjs')

const TASKS_FILE = 'tasks.json'
const MAX_FAILED = 500

function tasksPath() { return path.join(app.getPath('userData'), TASKS_FILE) }

function readTasks() {
  try { return JSON.parse(fs.readFileSync(tasksPath(), 'utf8')) } catch (_) { return [] }
}
function writeTasks(list) {
  const p = tasksPath()
  fs.mkdirSync(path.dirname(p), { recursive: true })
  const tmp = p + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(list.slice(0, 100), null, 2), 'utf8')
  fs.renameSync(tmp, p)
}

/* ---------------- 源文件解析 ---------------- */

function parseCsv(text) {
  const src = String(text).replace(/^\uFEFF/, '')
  const out = []
  let row = [], field = '', quoted = false, i = 0
  while (i < src.length) {
    const ch = src[i]
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i += 2; continue }
        quoted = false; i++; continue
      }
      field += ch; i++; continue
    }
    if (ch === '"' && field === '') { quoted = true; i++; continue }
    if (ch === ',') { row.push(field); field = ''; i++; continue }
    if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++
      row.push(field); out.push(row); row = []; field = ''; i++; continue
    }
    field += ch; i++
  }
  if (field !== '' || row.length) { row.push(field); out.push(row) }
  return out.filter((r) => r.some((c) => String(c).trim() !== ''))
}

function readSource(filePath) {
  const ext = path.extname(filePath).toLowerCase()
  const raw = fs.readFileSync(filePath, 'utf8')
  let headers, rows, format, geomFormat = null, geomField = null, declaredSrid = null

  if (ext === '.json' || ext === '.geojson') {
    const j = JSON.parse(raw)
    const features = j.type === 'FeatureCollection' ? j.features : (j.type === 'Feature' ? [j] : null)
    if (!features) throw new Error('不是有效的 GeoJSON：需要 FeatureCollection 或 Feature')
    const keys = []
    features.slice(0, 500).forEach((f) => Object.keys((f && f.properties) || {}).forEach((k) => { if (!keys.includes(k)) keys.push(k) }))
    headers = keys
    rows = features.map((f) => {
      const o = { ...(f.properties || {}) }
      o.__geom__ = f.geometry ? JSON.stringify(f.geometry) : null
      return o
    })
    format = 'GeoJSON'
    geomFormat = 'geojson'
    geomField = '__geom__'
    declaredSrid = (j.crs && j.crs.properties && j.crs.properties.name) || null
  } else {
    const grid = parseCsv(raw)
    if (!grid.length) throw new Error('CSV 文件为空')
    headers = grid[0].map((h, i) => String(h).trim() || ('col_' + (i + 1)))
    rows = grid.slice(1).map((r) => {
      const o = {}
      headers.forEach((h, i) => { o[h] = r[i] === undefined ? '' : String(r[i]) })
      return o
    })
    format = 'CSV'
    const geomKey = headers.find((h) => /^(geom|geometry|wkt|shape|the_geom)$/i.test(h)) ||
      headers.find((h) => rows.slice(0, 20).some((r) => /^\s*(POINT|LINESTRING|POLYGON|MULTI|GEOMETRYCOLLECTION)\s*\(/i.test(String(r[h] || ''))))
    if (geomKey) { geomField = geomKey; geomFormat = 'wkt' }
  }
  return { filePath, fileName: path.basename(filePath), format, headers, rows, geomField, geomFormat, declaredSrid, bytes: Buffer.byteLength(raw) }
}

function normalize(s) { return String(s || '').toLowerCase().replace(/[\s_\-]/g, '') }

function autoMapping(src, columns) {
  const used = new Set()
  return src.headers
    .filter((h) => h !== src.geomField)
    .map((h) => {
      const target = columns.find((c) => !used.has(c.column_name) && normalize(c.column_name) === normalize(h))
      if (target) used.add(target.column_name)
      return { source: h, target: target ? target.column_name : '', enabled: Boolean(target) }
    })
}

function autoGeomTarget(columns) {
  const g = columns.find((c) => S.isGeometry(c)) || columns.find((c) => /geom|shape|wkt/i.test(c.column_name))
  return g ? g.column_name : ''
}

function looksLikeWkt(v) {
  return /^\s*(POINT|LINESTRING|POLYGON|MULTIPOINT|MULTILINESTRING|MULTIPOLYGON|GEOMETRYCOLLECTION)\s*\(/i.test(String(v || ''))
}

/* ---------------- 服务 ---------------- */

function createIngestService(ctx) {
  const { db, isLive, describe } = ctx

  async function validateGeometry(values, geomFormat, srid) {
    if (!isLive() || !db.hasPostgis || !geomFormat || !values.length) return []
    const client = await db.pool.connect()
    const bad = []
    try {
      for (let i = 0; i < Math.min(values.length, 120); i++) {
        const v = values[i]
        if (!v) continue
        try {
          const expr = geomFormat === 'geojson'
            ? 'SELECT ST_IsValid(ST_SetSRID(ST_GeomFromGeoJSON($1), $2)) AS v'
            : 'SELECT ST_IsValid(ST_SetSRID(ST_GeomFromText($1), $2)) AS v'
          const r = await client.query(expr, [v, srid])
          if (!r.rows[0] || r.rows[0].v !== true) bad.push(i)
        } catch (_) { bad.push(i) }
      }
    } finally { client.release() }
    return bad
  }

  async function preview(input) {
    try {
      const src = readSource(input.filePath)
      const meta = await describe(input.schema, input.table)
      if (!meta.ok) return meta
      const columns = meta.columns || []
      const mapping = (input.mapping && input.mapping.length ? input.mapping : autoMapping(src, columns))
        .filter((m) => m.source !== src.geomField)
      // 渲染层未指定或传空值时自动匹配目标几何列，避免空串把自动映射覆盖掉
      const geomTarget = input.geomTarget || autoGeomTarget(columns)
      const geomFormat = src.geomFormat
      const sourceSrid = Number(input.sourceSrid) || 4490
      const targetSrid = Number(input.targetSrid) || (meta.geomColumns && meta.geomColumns[0] && meta.geomColumns[0].srid) || 4490

      const issues = []
      const limits = new Map(columns.map((c) => [c.column_name, c]))
      const sample = []
      const geomValues = []
      let emptyCells = 0

      src.rows.forEach((r, idx) => {
        const rowNo = idx + 2 // CSV 含表头
        if (idx < 5) sample.push({ ...r })
        mapping.filter((m) => m.enabled && m.target).forEach((m) => {
          const v = r[m.source]
          const col = limits.get(m.target)
          if (!col) return
          if (v == null || String(v).trim() === '') {
            emptyCells++
            if (col.is_nullable === 'NO' && !col.column_default) {
              issues.push({ row: rowNo, column: m.target, level: 'error', reason: '目标列非空且无默认值，源值为空' })
            }
            return
          }
          if (col.character_maximum_length && String(v).length > col.character_maximum_length) {
            issues.push({ row: rowNo, column: m.target, level: 'warning', reason: '超出 varchar(' + col.character_maximum_length + ')，将被截断或写入失败' })
          }
          if (S.isNumeric(col) && String(v).trim() !== '' && Number.isNaN(Number(String(v).replace(/,/g, '')))) {
            issues.push({ row: rowNo, column: m.target, level: 'error', reason: '不是有效数值：' + String(v).slice(0, 30) })
          }
        })
        if (geomTarget && src.geomField) {
          const g = r[src.geomField]
          if (g && geomFormat === 'wkt' && !looksLikeWkt(g)) {
            issues.push({ row: rowNo, column: geomTarget, level: 'error', reason: '几何值不是可识别的 WKT：' + String(g).slice(0, 40) })
          } else if (g) {
            geomValues.push({ row: rowNo, value: g })
          }
        }
      })

      const invalidGeom = await validateGeometry(geomValues.map((x) => x.value), geomFormat, sourceSrid)
      invalidGeom.forEach((i) => {
        issues.push({ row: geomValues[i].row, column: geomTarget, level: 'error', reason: '几何无效（自相交 / 环未闭合 / 解析失败）' })
      })

      const errorRows = [...new Set(issues.filter((x) => x.level === 'error').map((x) => x.row))]
      return {
        ok: true,
        fileName: src.fileName,
        format: src.format,
        bytes: src.bytes,
        headers: src.headers,
        geomField: src.geomField,
        geomFormat,
        geomTarget,
        mapping,
        columns: columns.map((c) => ({ name: c.column_name, type: c.udt_name || c.data_type, nullable: c.is_nullable, length: c.character_maximum_length, geometry: S.isGeometry(c) })),
        totalRows: src.rows.length,
        sample,
        issues: issues.slice(0, 200),
        issueTotal: issues.length,
        errorRows: errorRows.slice(0, MAX_FAILED),
        errorRowTotal: errorRows.length,
        emptyCells,
        sourceSrid,
        targetSrid,
        needTransform: sourceSrid !== targetSrid,
        mode: isLive() ? 'live' : 'demo',
        declaredSrid: src.declaredSrid
      }
      // 注意：这里绝不把整个源文件行数组回传给渲染层，只回传摘要与样本。
    } catch (err) {
      if (err instanceof SyntaxError) return { ok: false, code: 'FILE_ERROR', title: 'GeoJSON 解析失败', message: err.message, hint: '确认文件是标准 GeoJSON（FeatureCollection），且编码为 UTF-8。' }
      return fail(err, '预检')
    }
  }

  /** 生成单批 INSERT 的参数化 SQL；几何列用 ST_* 函数包住参数。 */
  function buildInsert(schema, table, mapping, geomTarget, geomFormat, sourceSrid, targetSrid, rows) {
    const fields = mapping.filter((m) => m.enabled && m.target).map((m) => m.target)
    if (geomTarget) fields.push(geomTarget)
    if (!fields.length) throw new Error('没有可写入的字段，请先在字段映射里勾选目标列。')
    const colSql = fields.map(S.quoteIdent).join(', ')
    const placeholders = []
    const params = []
    rows.forEach((r) => {
      const cells = []
      mapping.filter((m) => m.enabled && m.target).forEach((m) => {
        params.push(r[m.source] == null || r[m.source] === '' ? null : String(r[m.source]))
        cells.push('$' + params.length)
      })
      if (geomTarget) {
        const g = r.__geom_value__
        if (!g) {
          // 空几何直接写 NULL，绝不能多 push 参数（PG 会报参数个数不匹配）
          cells.push('NULL')
        } else {
          params.push(g)
          const p = '$' + params.length
          let expr = geomFormat === 'geojson'
            ? 'ST_SetSRID(ST_GeomFromGeoJSON(' + p + '), ' + sourceSrid + ')'
            : 'ST_SetSRID(ST_GeomFromText(' + p + '), ' + sourceSrid + ')'
          if (sourceSrid !== targetSrid) expr = 'ST_Transform(' + expr + ', ' + targetSrid + ')'
          cells.push(expr)
        }
      }
      placeholders.push('(' + cells.join(', ') + ')')
    })
    return {
      sql: 'INSERT INTO ' + S.qualified(schema, table) + ' (' + colSql + ') VALUES ' + placeholders.join(', '),
      params
    }
  }

  async function run(input, onProgress) {
    const startedAt = new Date().toISOString()
    const id = 'T' + Date.now().toString(36).toUpperCase()
    let client = null
    try {
      const pre = await preview(input)
      if (!pre.ok) return pre
      if (pre.errorRowTotal > MAX_FAILED) {
        return {
          ok: false, code: 'SQL_ERROR', title: '阻断问题行过多',
          message: `共 ${pre.errorRowTotal} 行存在阻断问题，超过单任务可跳过的上限（${MAX_FAILED} 行）。`,
          hint: '请先修正源文件里的错误，或拆分成多个文件入库，避免一次性跳过大量数据。'
        }
      }
      // 重新读源文件：主进程内自行 IO，不把大数组跨 IPC 来回传
      const src = readSource(input.filePath)
      const skip = new Set(pre.errorRows || [])
      const rows = src.rows.map((r, i) => ({ ...r, __geom_value__: src.geomField ? r[src.geomField] : null }))
        .filter((r, i) => !skip.has(i + 2))
      const skipped = src.rows.length - rows.length

      if (!isLive()) {
        // 演示模式：完整走一遍流程但不碰任何数据库，明确标注。
        for (let p = 0; p <= 100; p += 20) {
          if (onProgress) onProgress({ percent: p, message: '演示模式：模拟写入 ' + Math.round(rows.length * p / 100) + ' 行' })
          await new Promise((r) => setTimeout(r, 90))
        }
        const task = {
          id, title: '演示入库 · ' + src.fileName, fileName: src.fileName, format: src.format,
          schema: input.schema, table: input.table, mode: 'demo',
          startedAt, finishedAt: new Date().toISOString(), status: 'success',
          total: src.rows.length, inserted: rows.length, skipped,
          failedRows: [], message: '演示模式：未连接数据库，未写入任何数据。',
          sourceSrid: pre.sourceSrid, targetSrid: pre.targetSrid, mapping: pre.mapping
        }
        writeTasks([task, ...readTasks()])
        return { ok: true, task }
      }

      client = await db.pool.connect()
      await client.query('BEGIN')
      let inserted = 0
      const BATCH = 100
      for (let i = 0; i < rows.length; i += BATCH) {
        const chunk = rows.slice(i, i + BATCH)
        const built = buildInsert(input.schema, input.table, pre.mapping, pre.geomTarget,
          pre.geomFormat, pre.sourceSrid, pre.targetSrid, chunk)
        await client.query(built.sql, built.params)
        inserted += chunk.length
        if (onProgress) onProgress({ percent: Math.min(99, Math.round(inserted / Math.max(rows.length, 1) * 100)), message: '事务写入中 · ' + inserted + ' / ' + rows.length })
      }
      await client.query('COMMIT')
      client.release()
      client = null

      const failedRows = (pre.errorRows || []).slice(0, MAX_FAILED).map((rowNo) => ({
        row: rowNo,
        reason: (pre.issues.find((x) => x.row === rowNo && x.level === 'error') || {}).reason || '预检未通过',
        source: src.rows[rowNo - 2] || null
      }))
      const task = {
        id, title: src.fileName + ' → ' + input.schema + '.' + input.table,
        fileName: src.fileName, format: src.format, schema: input.schema, table: input.table,
        mode: 'live', startedAt, finishedAt: new Date().toISOString(),
        status: failedRows.length ? 'partial' : 'success',
        total: src.rows.length, inserted, skipped: failedRows.length,
        failedRows, message: '事务已提交：写入 ' + inserted + ' 行' + (failedRows.length ? '，跳过 ' + failedRows.length + ' 行（详见失败明细）' : ''),
        sourceSrid: pre.sourceSrid, targetSrid: pre.targetSrid, mapping: pre.mapping,
        geomTarget: pre.geomTarget, geomFormat: pre.geomFormat, geomField: src.geomField
      }
      writeTasks([task, ...readTasks()])
      if (onProgress) onProgress({ percent: 100, message: '事务已提交' })
      return { ok: true, task }
    } catch (err) {
      if (client) {
        try { await client.query('ROLLBACK') } catch (_) { /* ignore */ }
        try { client.release() } catch (_) { /* ignore */ }
      }
      const f = fail(err, '事务写入')
      const task = {
        id, title: (input.fileName || '入库任务') + ' → ' + (input.schema || '') + '.' + (input.table || ''),
        fileName: input.fileName || path.basename(input.filePath || ''), format: 'CSV/GeoJSON',
        schema: input.schema, table: input.table, mode: 'live',
        startedAt, finishedAt: new Date().toISOString(), status: 'failed',
        total: 0, inserted: 0, skipped: 0, failedRows: [],
        message: f.message, hint: f.hint, error: f.code
      }
      writeTasks([task, ...readTasks()])
      return { ...f, task }
    }
  }

  async function rerunFailed(id) {
    const task = readTasks().find((t) => t.id === id)
    if (!task) return { ok: false, message: '找不到任务 ' + id }
    if (!task.failedRows || !task.failedRows.length) return { ok: false, message: '该任务没有可重跑的失败行。' }
    if (!isLive()) return { ok: false, message: '演示模式的任务不能重跑；请先连接真实数据库。' }
    try {
      const client = await db.pool.connect()
      const rows = task.failedRows
        .filter((x) => x.source)
        .map((x) => ({ ...x.source, __geom_value__: x.source[task.geomField] || x.source.__geom__ || null }))
      if (!rows.length) { client.release(); return { ok: false, message: '失败行缺少源数据快照，无法单独重跑；请重新执行整个文件。' } }
      let inserted = 0
      try {
        await client.query('BEGIN')
        for (let i = 0; i < rows.length; i += 100) {
          const built = buildInsert(task.schema, task.table, task.mapping, task.geomTarget,
            task.geomFormat, task.sourceSrid, task.targetSrid, rows.slice(i, i + 100))
          await client.query(built.sql, built.params)
          inserted += Math.min(100, rows.length - i)
        }
        await client.query('COMMIT')
      } catch (err) {
        await client.query('ROLLBACK')
        throw err
      } finally { client.release() }
      const all = readTasks()
      const t = all.find((x) => x.id === id)
      if (t) {
        t.rerunAt = new Date().toISOString()
        t.rerunInserted = (t.rerunInserted || 0) + inserted
        t.status = 'success'
        t.message = '失败行已重跑：补写 ' + inserted + ' 行'
        writeTasks(all)
      }
      return { ok: true, inserted, message: '已补写 ' + inserted + ' 行' }
    } catch (err) {
      return fail(err, '重跑失败行')
    }
  }

  function list() { return { ok: true, items: readTasks() } }
  function clear() { writeTasks([]); return { ok: true } }

  return { preview, run, rerunFailed, list, clear, autoMapping, buildInsert }
}

module.exports = { createIngestService, parseCsv, readSource }
