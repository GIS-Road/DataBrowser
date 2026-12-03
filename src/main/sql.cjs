'use strict'

/**
 * 零信任 SQL 构造：
 * 1) 标识符一律通过 quoteIdent 校验并双引号包裹；
 * 2) WHERE 只接受「字段 运算符 值」的安全子集，值全部参数化；
 * 3) 不支持括号、子查询、函数调用、注释、分号、多语句。
 */

const IDENT_MAX = 63
const SAFE_TYPE = /^[a-z_][a-z0-9_ ]*$/i

function quoteIdent(name) {
  const s = String(name == null ? '' : name)
  if (!s || s.length > IDENT_MAX) throw new Error('非法的标识符：' + s)
  if (/[\u0000-\u001f;'"\\/]/.test(s) || /--|\/\*|\*\//.test(s)) {
    throw new Error('非法的标识符：' + s)
  }
  // 这里额外排除单引号与反斜杠；双引号用 PG 标准转义
  return '"' + s.replace(/"/g, '""') + '"'
}

function qualified(schema, table) {
  return quoteIdent(schema) + '.' + quoteIdent(table)
}

function isGeometry(col) {
  const t = String(col.udt_name || col.data_type || '').toLowerCase()
  return t === 'geometry' || t === 'geography' || t === 'USER-DEFINED'.toLowerCase() && /geom/.test(col.column_name || '')
}

function isNumeric(col) {
  const t = String(col.udt_name || col.data_type || '').toLowerCase()
  return /^(int2|int4|int8|numeric|float4|float8|smallint|integer|bigint|real|double precision)$/.test(t)
}

/** 拆出 AND / OR 段，跳过引号内的内容。不支持括号（遇到直接报错）。 */
function splitConditions(expr) {
  if (/[();]/.test(expr) || /--|\/\*/.test(expr)) {
    throw new Error('WHERE 不支持括号、分号、注释与多语句；请使用「字段 运算符 值」并用 AND / OR 连接。')
  }
  const out = []
  let buf = ''
  let quote = null
  let pendingJoin = null
  let i = 0
  while (i < expr.length) {
    const ch = expr[i]
    if (quote) {
      buf += ch
      if (ch === quote) {
        if (expr[i + 1] === quote) { buf += expr[i + 1]; i += 2; continue }
        quote = null
      }
      i++
      continue
    }
    if (ch === "'" || ch === '"') { quote = ch; buf += ch; i++; continue }
    const m = /^(AND|OR)\b/i.exec(expr.slice(i))
    if (m && (i === 0 || /\s/.test(expr[i - 1])) && /\s/.test(expr[i + m[0].length] || ' ')) {
      if (!buf.trim()) throw new Error('WHERE 里的 AND / OR 位置不对。')
      out.push({ text: buf.trim(), join: pendingJoin })
      pendingJoin = m[1].toUpperCase()
      buf = ''
      i += m[0].length
      continue
    }
    buf += ch
    i++
  }
  if (quote) throw new Error('WHERE 里有未闭合的引号。')
  if (buf.trim()) out.push({ text: buf.trim(), join: pendingJoin })
  if (!out.length) throw new Error('WHERE 表达式为空。')
  return out
}

function unquoteValue(raw) {
  const s = String(raw).trim()
  if (s.length >= 2 && ((s[0] === "'" && s.endsWith("'")) || (s[0] === '"' && s.endsWith('"')))) {
    const q = s[0]
    return s.slice(1, -1).split(q + q).join(q)
  }
  if (/^null$/i.test(s)) return null
  return s
}

const COND_RE = /^(?:"([^"]+)"|([A-Za-z_][\w$]*))\s*(>=|<=|<>|!=|=|>|<|ILIKE|LIKE)\s*(.+)$/i
const NULL_RE = /^(?:"([^"]+)"|([A-Za-z_][\w$]*))\s+IS\s+(NOT\s+)?NULL$/i

/**
 * @returns {{sql:string, params:any[], mode:string}}
 * mode: none | keyword | structured
 */
function compileWhere(raw, columns) {
  const expr = String(raw == null ? '' : raw).trim()
  if (!expr) return { sql: '', params: [], mode: 'none' }

  const list = Array.isArray(columns) ? columns : []
  const byName = new Map()
  list.forEach((c) => byName.set(String(c.column_name || c.name).toLowerCase(), c))
  const hasOp = /(>=|<=|<>|!=|=|>|<)|\b(ILIKE|LIKE|IS\s+(NOT\s+)?NULL)\b/i.test(expr)

  // 关键字模式：对所有非几何的文本可搜列做参数化 ILIKE
  if (!hasOp) {
    const candidates = list.filter((c) => !isGeometry(c))
    if (!candidates.length) return { sql: '', params: [], mode: 'none' }
    const params = ['%' + expr + '%']
    const sql = '(' + candidates.map((c) => quoteIdent(c.column_name || c.name) + '::text ILIKE $1').join(' OR ') + ')'
    return { sql, params, mode: 'keyword' }
  }

  const parts = splitConditions(expr)
  const params = []
  const chunks = []
  parts.forEach((part, idx) => {
    const colName = (part.text.match(COND_RE) || part.text.match(NULL_RE) || [])
    const name = colName[1] || colName[2]
    if (!name) throw new Error('无法解析条件「' + part.text + '」，请用「字段 运算符 值」的写法。')
    const col = byName.get(name.toLowerCase())
    if (!col) throw new Error('字段「' + name + '」不在当前表里。可用字段：' + list.map((c) => c.column_name || c.name).join(', '))
    if (isGeometry(col)) throw new Error('几何列「' + name + '」不能作为 WHERE 条件；请改用属性字段。')
    const quoted = quoteIdent(col.column_name || col.name)
    const join = idx === 0 ? '' : ' ' + (part.join || 'AND') + ' '

    const nm = NULL_RE.exec(part.text)
    if (nm) {
      chunks.push(join + quoted + ' IS ' + (nm[3] ? 'NOT ' : '') + 'NULL')
      return
    }
    const m = COND_RE.exec(part.text)
    const op = m[3].toUpperCase() === '!=' ? '<>' : m[3].toUpperCase()
    const value = unquoteValue(m[4])
    if (value === null) {
      chunks.push(join + quoted + (op === '=' ? ' IS NULL' : op === '<>' ? ' IS NOT NULL' : ' ' + op + ' NULL'))
      return
    }
    params.push(value)
    const n = '$' + params.length
    if (op === 'ILIKE' || op === 'LIKE') {
      const pattern = String(value).includes('%') ? String(value) : '%' + value + '%'
      params[params.length - 1] = pattern
      chunks.push(join + quoted + '::text ' + op + ' ' + n)
    } else if (isNumeric(col)) {
      const udt = String(col.udt_name || '').toLowerCase()
      const cast = SAFE_TYPE.test(udt) ? '::' + udt : ''
      chunks.push(join + quoted + ' ' + op + ' ' + n + cast)
    } else {
      chunks.push(join + quoted + '::text ' + op + ' ' + n)
    }
  })
  return { sql: chunks.join(''), params, mode: 'structured' }
}

/**
 * 把几何列替换成 SQL 层截断的 WKT 摘要，避免一条 WKT 撑爆网格。
 * 其余列统一 ::text，绕过 JS 的 Date / Buffer / BigInt 类型坑，也让时间戳保持服务端原始表示。
 */
function selectExpression(col, wktLimit) {
  const name = quoteIdent(col.column_name || col.name)
  const udt = String(col.udt_name || '').toLowerCase()
  if (isGeometry(col)) {
    return 'CASE WHEN ' + name + ' IS NULL THEN NULL ELSE left(ST_AsText(' + name + '::geometry), ' +
      (Number(wktLimit) || 72) + ') END AS ' + name
  }
  if (udt === 'bytea') return 'left(encode(' + name + ", 'hex'), 72) AS " + name
  return name + '::text AS ' + name
}

/** 导出用：几何列给完整 WKT。 */
function exportExpression(col) {
  const name = quoteIdent(col.column_name || col.name)
  if (isGeometry(col)) return 'CASE WHEN ' + name + ' IS NULL THEN NULL ELSE ST_AsText(' + name + '::geometry) END AS ' + name
  const udt = String(col.udt_name || '').toLowerCase()
  if (udt === 'bytea') return 'encode(' + name + ", 'hex') AS " + name
  return name + '::text AS ' + name
}

module.exports = { quoteIdent, qualified, isGeometry, isNumeric, compileWhere, selectExpression, exportExpression }
