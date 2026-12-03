'use strict'

/**
 * 演示数据模式：没有配置 PostgreSQL 时，界面依然完整可点。
 * 所有数字与几何均为本地样例，界面标题栏会明确标注「演示数据」，不冒充真实统计。
 */

function cols(defs) {
  return defs.map(([column_name, data_type, udt_name, extra]) => ({
    column_name,
    data_type,
    udt_name: udt_name || data_type,
    character_maximum_length: null,
    numeric_precision: null,
    is_nullable: 'YES',
    column_default: null,
    ...(extra || {})
  }))
}

const BASE_COLS = [
  ['gid', 'integer', 'int4', { is_nullable: 'NO' }],
  ['geom', 'USER-DEFINED', 'geometry', {}],
  ['updated_at', 'timestamp without time zone', 'timestamp', {}]
]

function table(name, geomType, srid, extraCols, rows) {
  const base = cols(BASE_COLS)
  const columns = [base[0], ...extraCols, base[1], base[2]]
  return {
    schema: 'public',
    name,
    kind: 'table',
    geomColumn: 'geom',
    geomType,
    srid,
    primaryKey: 'gid',
    columns,
    indexes: [
      { indexname: name + '_pkey', method: 'btree', columns: 'gid', note: '主键' },
      { indexname: 'idx_' + name + '_geom', method: 'gist', columns: 'geom', note: '空间索引已建立' }
    ],
    rows
  }
}

function row(gid, vals, wkt, time) {
  return { gid, ...vals, geom: wkt, updated_at: time }
}

const TABLES = [
  table('land_parcel', 'POLYGON', 4490, cols([
    ['parcel_code', 'character varying', 'varchar'],
    ['land_use', 'character varying', 'varchar'],
    ['area_m2', 'numeric', 'numeric']
  ]), [
    row(1001, { parcel_code: '530112001001', land_use: '城镇住宅用地', area_m2: 8421.36 }, 'POLYGON ((102.71 25.04, 102.72 25.04, 102.72 25.05, 102.71 25.04))', '2026-11-18 09:12'),
    row(1002, { parcel_code: '530112001002', land_use: '商业服务业用地', area_m2: 3210.80 }, 'POLYGON ((102.72 25.04, 102.73 25.04, 102.73 25.05, 102.72 25.04))', '2026-11-18 09:12'),
    row(1003, { parcel_code: '530112001003', land_use: '工业用地', area_m2: 15680.42 }, 'POLYGON ((102.73 25.03, 102.75 25.03, 102.75 25.05, 102.73 25.03))', '2026-11-18 09:13'),
    row(1004, { parcel_code: '530112001004', land_use: '耕地', area_m2: 28430.15 }, 'POLYGON ((102.70 25.02, 102.72 25.02, 102.72 25.03, 102.70 25.02))', '2026-11-18 09:13'),
    row(1005, { parcel_code: '530112001005', land_use: '林地', area_m2: 51290.60 }, 'POLYGON ((102.69 25.01, 102.71 25.01, 102.71 25.02, 102.69 25.01))', '2026-11-19 09:14'),
    row(1006, { parcel_code: '530112001006', land_use: '公共设施用地', area_m2: 6740.25 }, 'POLYGON ((102.74 25.05, 102.75 25.05, 102.75 25.06, 102.74 25.05))', '2026-11-19 14:02'),
    row(1007, { parcel_code: '530112001007', land_use: '城镇住宅用地', area_m2: 9320.77 }, 'POLYGON ((102.75 25.05, 102.76 25.05, 102.76 25.06, 102.75 25.05))', '2026-11-19 14:02'),
    row(1008, { parcel_code: '530112001008', land_use: '交通运输用地', area_m2: 4210.33 }, 'POLYGON ((102.76 25.04, 102.77 25.04, 102.77 25.05, 102.76 25.04))', '2026-11-19 14:03'),
    row(1009, { parcel_code: '530112001009', land_use: '水域', area_m2: 18760.90 }, 'POLYGON ((102.68 25.06, 102.70 25.06, 102.70 25.07, 102.68 25.06))', '2026-11-20 10:31'),
    row(1010, { parcel_code: '530112001010', land_use: '耕地', area_m2: 12340.00 }, 'POLYGON ((102.67 25.07, 102.69 25.07, 102.69 25.08, 102.67 25.07))', '2026-11-20 10:31'),
    row(1011, { parcel_code: '530112001011', land_use: '商业服务业用地', area_m2: 2980.45 }, 'POLYGON ((102.77 25.06, 102.78 25.06, 102.78 25.07, 102.77 25.06))', '2026-11-21 08:55'),
    row(1012, { parcel_code: '530112001012', land_use: '工业用地', area_m2: 22110.68 }, 'POLYGON ((102.78 25.03, 102.80 25.03, 102.80 25.05, 102.78 25.03))', '2026-11-21 08:55')
  ]),
  table('road_network', 'LINESTRING', 4490, cols([
    ['road_name', 'character varying', 'varchar'],
    ['road_level', 'character varying', 'varchar'],
    ['length_m', 'numeric', 'numeric']
  ]), [
    row(201, { road_name: '昆楚高速', road_level: '高速公路', length_m: 42800.00 }, 'LINESTRING (102.60 25.02, 102.90 25.10)', '2026-10-08 11:20'),
    row(202, { road_name: '禄丰联络线', road_level: '一级公路', length_m: 12650.50 }, 'LINESTRING (102.65 25.05, 102.73 25.08)', '2026-10-08 11:20'),
    row(203, { road_name: '金山南路', road_level: '城市主干道', length_m: 3840.20 }, 'LINESTRING (102.70 25.01, 102.72 25.04)', '2026-10-09 09:14'),
    row(204, { road_name: '城北环路', road_level: '城市次干道', length_m: 5120.75 }, 'LINESTRING (102.71 25.05, 102.76 25.05)', '2026-10-09 09:14'),
    row(205, { road_name: '侏罗山大道', road_level: '城市主干道', length_m: 6710.30 }, 'LINESTRING (102.69 25.07, 102.75 25.07)', '2026-10-10 16:40'),
    row(206, { road_name: '西山路', road_level: '城市支路', length_m: 1980.60 }, 'LINESTRING (102.68 25.03, 102.70 25.04)', '2026-10-10 16:40'),
    row(207, { road_name: '滨河路', road_level: '城市支路', length_m: 2560.90 }, 'LINESTRING (102.73 25.02, 102.75 25.03)', '2026-10-11 10:05'),
    row(208, { road_name: '园区一号路', road_level: '园区道路', length_m: 1420.15 }, 'LINESTRING (102.77 25.03, 102.79 25.04)', '2026-10-11 10:05'),
    row(209, { road_name: '金山北路', road_level: '城市主干道', length_m: 4320.80 }, 'LINESTRING (102.70 25.06, 102.70 25.09)', '2026-10-12 08:30'),
    row(210, { road_name: '联络支线', road_level: '乡村道路', length_m: 3870.45 }, 'LINESTRING (102.64 25.08, 102.68 25.09)', '2026-10-12 08:30')
  ]),
  table('admin_division', 'MULTIPOLYGON', 4490, cols([
    ['div_code', 'character varying', 'varchar'],
    ['div_name', 'character varying', 'varchar'],
    ['level', 'character varying', 'varchar']
  ]), [
    row(1, { div_code: '530000', div_name: '云南省', level: '省级' }, 'MULTIPOLYGON (((102.1 24.4, 103.4 24.4, 103.4 25.6, 102.1 24.4)))', '2026-09-01 09:00'),
    row(2, { div_code: '530100', div_name: '昆明市', level: '市级' }, 'MULTIPOLYGON (((102.5 24.7, 103.1 24.7, 103.1 25.4, 102.5 24.7)))', '2026-09-01 09:00'),
    row(3, { div_code: '530112', div_name: '西山区', level: '县级' }, 'MULTIPOLYGON (((102.6 24.9, 102.8 24.9, 102.8 25.1, 102.6 24.9)))', '2026-09-01 09:01'),
    row(4, { div_code: '532331', div_name: '禄丰市', level: '县级' }, 'MULTIPOLYGON (((102.0 25.0, 102.3 25.0, 102.3 25.3, 102.0 25.0)))', '2026-09-01 09:01'),
    row(5, { div_code: '530102', div_name: '五华区', level: '县级' }, 'MULTIPOLYGON (((102.6 25.0, 102.8 25.0, 102.8 25.2, 102.6 25.0)))', '2026-09-02 10:12'),
    row(6, { div_code: '530111', div_name: '官渡区', level: '县级' }, 'MULTIPOLYGON (((102.7 24.9, 102.9 24.9, 102.9 25.1, 102.7 24.9)))', '2026-09-02 10:12'),
    row(7, { div_code: '532300', div_name: '楚雄州', level: '市级' }, 'MULTIPOLYGON (((101.5 24.8, 102.3 24.8, 102.3 25.6, 101.5 24.8)))', '2026-09-02 10:13'),
    row(8, { div_code: '530103', div_name: '盘龙区', level: '县级' }, 'MULTIPOLYGON (((102.6 25.0, 102.8 25.0, 102.8 25.2, 102.6 25.0)))', '2026-09-03 15:20'),
    row(9, { div_code: '530114', div_name: '呈贡区', level: '县级' }, 'MULTIPOLYGON (((102.8 24.8, 103.0 24.8, 103.0 25.0, 102.8 24.8)))', '2026-09-03 15:20'),
    row(10, { div_code: '532324', div_name: '武定县', level: '县级' }, 'MULTIPOLYGON (((102.2 25.3, 102.5 25.3, 102.5 25.6, 102.2 25.3)))', '2026-09-03 15:21')
  ]),
  table('poi', 'POINT', 4490, cols([
    ['poi_name', 'character varying', 'varchar'],
    ['category', 'character varying', 'varchar'],
    ['district', 'character varying', 'varchar']
  ]), [
    row(301, { poi_name: '禄丰恐龙博物馆', category: '文化设施', district: '禄丰市' }, 'POINT (102.07 25.14)', '2026-11-01 13:20'),
    row(302, { poi_name: '西山森林公园', category: '公园', district: '西山区' }, 'POINT (102.63 25.02)', '2026-11-01 13:20'),
    row(303, { poi_name: '昆明南站', category: '交通枢纽', district: '呈贡区' }, 'POINT (102.87 24.97)', '2026-11-02 08:45'),
    row(304, { poi_name: '滇池海埂大坝', category: '景点', district: '西山区' }, 'POINT (102.65 24.96)', '2026-11-02 08:45'),
    row(305, { poi_name: '楚雄州政务中心', category: '政务设施', district: '楚雄州' }, 'POINT (101.55 25.03)', '2026-11-03 10:10'),
    row(306, { poi_name: '金山镇卫生院', category: '医疗', district: '禄丰市' }, 'POINT (102.08 25.13)', '2026-11-03 10:10'),
    row(307, { poi_name: '云南民族村', category: '景点', district: '西山区' }, 'POINT (102.67 24.94)', '2026-11-04 16:05'),
    row(308, { poi_name: '禄丰客运站', category: '交通枢纽', district: '禄丰市' }, 'POINT (102.06 25.15)', '2026-11-04 16:05'),
    row(309, { poi_name: '翠湖公园', category: '公园', district: '五华区' }, 'POINT (102.71 25.05)', '2026-11-05 09:30'),
    row(310, { poi_name: '云南省图书馆', category: '文化设施', district: '五华区' }, 'POINT (102.70 25.06)', '2026-11-05 09:30')
  ])
]

function find(schema, name) {
  return TABLES.find((t) => t.schema === schema && t.name === name) || null
}

function listObjects() {
  return {
    ok: true,
    schemas: ['public'],
    tables: TABLES.map((t) => ({
      schema: t.schema, name: t.name, kind: 'table',
      geomColumn: t.geomColumn, geomType: t.geomType, srid: t.srid
    })),
    views: [{ schema: 'public', name: 'geometry_columns', kind: 'view', geomColumn: null, geomType: null, srid: null }],
    hasPostgis: true
  }
}

function describeTable(schema, name) {
  const t = find(schema, name)
  if (!t) return { ok: false, code: 'RELATION_MISSING', message: '演示数据里没有这张表：' + schema + '.' + name }
  return {
    ok: true,
    columns: t.columns,
    indexes: t.indexes,
    primaryKey: t.primaryKey,
    geomColumns: [{ column_name: t.geomColumn, type: t.geomType, srid: t.srid, coord_dimension: 2 }],
    hasPostgis: true
  }
}

function match(row, expr) {
  const e = String(expr || '').trim()
  if (!e) return true
  const keys = Object.keys(row).filter((k) => k !== 'geom')
  if (!/(=|>|<|>=|<=|<>|!=|\bLIKE\b|\bILIKE\b|\bIS\b)/i.test(e)) {
    const k = e.toLowerCase()
    return keys.some((c) => String(row[c] == null ? '' : row[c]).toLowerCase().includes(k))
  }
  const m = /^([A-Za-z_][\w$]*)\s*(>=|<=|<>|!=|=|>|<|ILIKE|LIKE)\s*(.+)$/i.exec(e)
  if (!m) return true
  const col = m[1], op = m[2].toUpperCase(), raw = m[3].trim().replace(/^['"]|['"]$/g, '')
  if (!(col in row)) return true
  const left = row[col]
  if (op === 'ILIKE' || op === 'LIKE') return String(left == null ? '' : left).toLowerCase().includes(raw.toLowerCase())
  if (/^(>|<|>=|<=)$/.test(op)) {
    const a = Number(left), b = Number(raw)
    if (!Number.isNaN(a) && !Number.isNaN(b)) return op === '>' ? a > b : op === '<' ? a < b : op === '>=' ? a >= b : a <= b
    return op === '>' ? String(left) > raw : op === '<' ? String(left) < raw : op === '>=' ? String(left) >= raw : String(left) <= raw
  }
  const eq = String(left) === raw
  return op === '=' ? eq : !eq
}

function queryRows(opts) {
  const t = find(opts.schema, opts.table)
  if (!t) return { ok: false, code: 'RELATION_MISSING', message: '表不存在：' + opts.schema + '.' + opts.table }
  const limit = Math.min(Math.max(Number(opts.limit) || 200, 1), 1000)
  const offset = Math.max(Number(opts.offset) || 0, 0)
  const filtered = t.rows.filter((r) => match(r, opts.where))
  const slice = filtered.slice(offset, offset + limit).map((r) => ({ ...r, __ctid: '(' + t.rows.indexOf(r) + ',1)' }))
  return {
    ok: true,
    columns: t.columns.map((c) => ({ ...c, isGeometry: c.udt_name === 'geometry' })),
    geomColumns: [{ column_name: t.geomColumn, type: t.geomType, srid: t.srid }],
    rows: slice,
    total: filtered.length,
    offset,
    limit,
    primaryKey: t.primaryKey,
    whereMode: opts.where ? 'keyword' : 'none',
    elapsedMs: 0,
    truncated: false
  }
}

function rowGeometry(opts) {
  const t = find(opts.schema, opts.table)
  if (!t) return { ok: false, message: '表不存在' }
  const idx = Number(String(opts.ctid || '').replace(/[^\d]/g, '').slice(0, 3)) || 0
  const r = t.rows.find((x) => String(x[t.primaryKey]) === String(opts.keyValue)) || t.rows[idx] || t.rows[0]
  return {
    ok: true,
    wkt: r.geom,
    geomType: t.geomType,
    srid: t.srid,
    valid: true,
    points: (r.geom.match(/\d+\.\d+/g) || []).length / 2,
    lengthChars: r.geom.length
  }
}

function exportRows(opts) {
  const t = find(opts.schema, opts.table)
  if (!t) return []
  return t.rows.filter((r) => match(r, opts.where))
}

module.exports = { listObjects, describeTable, queryRows, rowGeometry, exportRows, TABLES }
