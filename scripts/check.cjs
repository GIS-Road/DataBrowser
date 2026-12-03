'use strict'

/**
 * 不依赖 Electron GUI 的自检：纯逻辑链路 + IPC 契约一致性。
 * 运行：npm run check
 */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')

const ROOT = path.join(__dirname, '..')
const S = require(path.join(ROOT, 'src/main/sql.cjs'))
const demo = require(path.join(ROOT, 'src/main/demo.cjs'))
const { fail } = require(path.join(ROOT, 'src/main/errors.cjs'))
const { parseCsv, readSource, createIngestService } = require(path.join(ROOT, 'src/main/ingest.cjs'))

let passed = 0
function t(name, fn) {
  try { fn(); passed++; console.log('  ok  ' + name) }
  catch (err) { console.error('  FAIL ' + name + ' → ' + err.message); process.exitCode = 1 }
}
async function ta(name, fn) {
  try { await fn(); passed++; console.log('  ok  ' + name) }
  catch (err) { console.error('  FAIL ' + name + ' → ' + err.message); process.exitCode = 1 }
}

async function main() {
  console.log('\n[1] SQL 安全子集')
  const cols = demo.describeTable('public', 'land_parcel').columns
  t('标识符拒绝分号与注释', () => {
    assert.throws(() => S.quoteIdent('a; DROP TABLE x'))
    assert.throws(() => S.quoteIdent('a--x'))
    assert.equal(S.quoteIdent('gid'), '"gid"')
  })
  t('空 WHERE 不生成条件', () => {
    const r = S.compileWhere('', cols)
    assert.equal(r.sql, '')
    assert.equal(r.mode, 'none')
  })
  t('关键字走参数化全字段 ILIKE', () => {
    const r = S.compileWhere('耕地', cols)
    assert.equal(r.mode, 'keyword')
    assert.deepEqual(r.params, ['%耕地%'])
    assert.ok(r.sql.includes('ILIKE $1'))
    assert.ok(!r.sql.includes('耕地'))
  })
  t('数值比较带类型 cast', () => {
    const r = S.compileWhere('gid > 1000', cols)
    assert.equal(r.mode, 'structured')
    assert.ok(r.sql.includes('"gid" > $1::int4'))
    assert.deepEqual(r.params, ['1000'])
  })
  t('AND 组合与多参数编号正确', () => {
    const r = S.compileWhere("land_use = 耕地 AND area_m2 >= 5000", cols)
    assert.equal(r.params.length, 2)
    assert.ok(r.sql.includes(' AND '))
    assert.ok(r.sql.includes('$1') && r.sql.includes('$2'))
  })
  t('IS NULL / LIKE', () => {
    assert.ok(S.compileWhere('land_use IS NULL', cols).sql.includes('IS NULL'))
    const r = S.compileWhere('parcel_code LIKE 530112', cols)
    assert.deepEqual(r.params, ['%530112%'])
  })
  t('注入与非法字段被拒绝', () => {
    assert.throws(() => S.compileWhere('gid = 1; DROP TABLE x', cols))
    assert.throws(() => S.compileWhere('gid = (SELECT 1)', cols))
    assert.throws(() => S.compileWhere('not_a_column = 1', cols))
    assert.throws(() => S.compileWhere('geom = 1', cols))
  })
  t('几何列在 SELECT 里只取 72 字符摘要', () => {
    const g = cols.find((c) => c.column_name === 'geom')
    const expr = S.selectExpression(g)
    assert.ok(expr.includes('left(ST_AsText'))
    assert.ok(expr.includes('72'))
    assert.ok(!S.selectExpression(cols[0]).includes('ST_'))
  })

  console.log('\n[2] 演示数据 / 分页 / 行检查器')
  t('对象树含 4 张表与几何元数据', () => {
    const r = demo.listObjects()
    assert.equal(r.tables.length, 4)
    assert.equal(r.tables[0].geomType, 'POLYGON')
    assert.equal(r.tables[0].srid, 4490)
  })
  t('服务端分页返回 8 / 共 12 行', () => {
    const r = demo.queryRows({ schema: 'public', table: 'land_parcel', limit: 8, offset: 0 })
    assert.equal(r.rows.length, 8)
    assert.equal(r.total, 12)
    assert.ok(r.rows[0].__ctid)
  })
  t('关键字过滤与 WHERE 条件', () => {
    assert.equal(demo.queryRows({ schema: 'public', table: 'land_parcel', limit: 50, offset: 0, where: '耕地' }).total, 2)
    assert.equal(demo.queryRows({ schema: 'public', table: 'land_parcel', limit: 50, offset: 0, where: 'gid > 1009' }).total, 3)
  })
  t('完整 WKT 只在行检查器返回', () => {
    const r = demo.rowGeometry({ schema: 'public', table: 'land_parcel', keyValue: 1001 })
    assert.equal(r.ok, true)
    assert.ok(r.wkt.startsWith('POLYGON (('))
    assert.equal(r.srid, 4490)
  })

  console.log('\n[3] 错误分类')
  t('认证 / 端口 / 库不存在 / 权限 分到不同类别', () => {
    assert.equal(fail({ code: '28P01', message: 'password authentication failed' }).code, 'AUTH_FAILED')
    assert.equal(fail({ code: 'ECONNREFUSED', message: 'connect ECONNREFUSED' }).code, 'PORT_REFUSED')
    assert.equal(fail({ code: '3D000', message: 'database "x" does not exist' }).code, 'DB_NOT_FOUND')
    assert.equal(fail({ code: 'ENOTFOUND', message: 'getaddrinfo ENOTFOUND' }).code, 'HOST_UNREACHABLE')
    assert.equal(fail({ code: '42501', message: 'permission denied' }).code, 'PERMISSION_DENIED')
    assert.ok(fail({ code: '28P01', message: 'x' }).hint.length > 10)
  })

  console.log('\n[4] CSV / GeoJSON 解析')
  t('引号、逗号、换行、转义', () => {
    const rows = parseCsv('a,b\r\n1,"x,y"\r\n2,"he said ""hi"""\r\n')
    assert.equal(rows.length, 3)
    assert.deepEqual(rows[1], ['1', 'x,y'])
    assert.deepEqual(rows[2], ['2', 'he said "hi"'])
  })
  const tmpCsv = path.join(os.tmpdir(), 'pg-ingest-check.csv')
  fs.writeFileSync(tmpCsv,
    'parcel_code,land_use,area_m2,geom\r\n' +
    '530112001099,耕地,1234.5,"POLYGON ((102.7 25.0, 102.8 25.0, 102.8 25.1, 102.7 25.0))"\r\n' +
    '530112001100,林地,abcd,POINT (102.7 25.0)\r\n', 'utf8')
  t('readSource 识别 WKT 几何列', () => {
    const s = readSource(tmpCsv)
    assert.equal(s.format, 'CSV')
    assert.equal(s.geomField, 'geom')
    assert.equal(s.geomFormat, 'wkt')
    assert.equal(s.rows.length, 2)
  })

  console.log('\n[5] 入库预检链路（演示模式，不写库）')
  const svc = createIngestService({
    db: { hasPostgis: false },
    isLive: () => false,
    describe: async (s, n) => demo.describeTable(s, n)
  })
  await ta('字段自动映射 + 阻断问题定位', async () => {
    const r = await svc.preview({ filePath: tmpCsv, schema: 'public', table: 'land_parcel', sourceSrid: 4490, targetSrid: 4490 })
    assert.equal(r.ok, true)
    assert.equal(r.totalRows, 2)
    assert.equal(r.geomFormat, 'wkt')
    assert.equal(r.geomTarget, 'geom')
    assert.ok(r.mapping.find((m) => m.source === 'parcel_code' && m.target === 'parcel_code'))
    // 第二行 area_m2 = abcd 不是数值 → 应被标记为阻断
    assert.ok(r.errorRows.includes(3), '第 3 行（CSV 行号）应被标为阻断，实际：' + JSON.stringify(r.errorRows))
    assert.ok(!('_src' in r), '预检结果不得把整个源文件行数组回传给渲染层')
    assert.ok(r.sample.length <= 5)
  })
  await ta('INSERT 占位符与参数一一对应（含空几何）', async () => {
    const r = await svc.preview({ filePath: tmpCsv, schema: 'public', table: 'land_parcel', sourceSrid: 4490, targetSrid: 4490 })
    const built = svc.buildInsert('public', 'land_parcel', r.mapping, r.geomTarget, r.geomFormat, 4490, 4490, [
      { parcel_code: 'A', land_use: '耕地', area_m2: '1', __geom_value__: 'POINT (1 1)' },
      { parcel_code: 'B', land_use: '林地', area_m2: '2', __geom_value__: null }
    ])
    const marks = (built.sql.match(/\$\d+/g) || []).length
    assert.equal(marks, built.params.length, '占位符 ' + marks + ' 个，参数 ' + built.params.length + ' 个')
    assert.ok(built.sql.includes('ST_SetSRID(ST_GeomFromText'))
    assert.ok(built.sql.includes(', NULL)'))
  })
  fs.unlinkSync(tmpCsv)

  console.log('\n[6] IPC 契约一致性')
  t('api.js 的每个调用都能在 preload 白名单与 ipcMain.handle 里找到', () => {
    const preload = fs.readFileSync(path.join(ROOT, 'src/main/preload.cjs'), 'utf8')
    const api = fs.readFileSync(path.join(ROOT, 'src/renderer/src/api.js'), 'utf8')
    const index = fs.readFileSync(path.join(ROOT, 'src/main/index.cjs'), 'utf8')
    // 只取 CHANNELS 数组块，避免把 ipcRenderer.on 的事件通道误判成 handler
    const block = preload.slice(preload.indexOf('const CHANNELS = ['), preload.indexOf(']', preload.indexOf('const CHANNELS = [')))
    const channels = [...block.matchAll(/'([a-z]+:[a-zA-Z]+)'/g)].map((m) => m[1])
    const camel = (s) => s.replace(/:(.)/g, (_, c) => c.toUpperCase())
    const called = [...api.matchAll(/call\('([A-Za-z]+)'\)/g)].map((m) => m[1])
    assert.ok(channels.length >= 20, '白名单通道数量异常：' + channels.length)
    called.forEach((name) => {
      assert.ok(channels.some((c) => camel(c) === name), 'api.js 调用了未暴露的方法：' + name)
    })
    channels.forEach((c) => {
      assert.ok(index.includes("handle('" + c + "'"), '主进程没有注册 handler：' + c)
    })
  })
  t('构建产物存在', () => {
    assert.ok(fs.existsSync(path.join(ROOT, 'dist/renderer/index.html')))
  })

  console.log('\n通过 ' + passed + ' 项检查' + (process.exitCode ? '（有失败）' : '，全部通过') + '\n')
}

main().catch((err) => { console.error(err); process.exit(1) })
