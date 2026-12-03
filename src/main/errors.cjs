'use strict'

/**
 * 把 pg / 网络异常翻译成「可操作的提示」。
 * 产品要求：连接失败不能只说「连接失败」，必须分五类给出下一步做什么。
 */
const CATALOG = {
  HOST_UNREACHABLE: {
    title: '主机不可达',
    hint: '检查主机名 / IP 是否写错、目标机器是否开机、以及本机网络或 VPN 是否连通。若走内网，先 ping 一下。'
  },
  PORT_REFUSED: {
    title: '端口拒绝连接',
    hint: '主机通但端口没监听：确认 PostgreSQL 服务已启动、端口是否为 5432，以及 pg_hba.conf / 防火墙是否放行本机 IP。'
  },
  AUTH_FAILED: {
    title: '认证失败',
    hint: '用户名或密码不对。也可能是 pg_hba.conf 对该来源 IP 要求 scram-sha-256；如用域账号请换成具备登录权限的 role。'
  },
  DB_NOT_FOUND: {
    title: '数据库不存在',
    hint: '数据库名拼写有误，或该库在另一台实例上。可用 psql \\l 先列出实际库名。'
  },
  POSTGIS_MISSING: {
    title: '未检测到 PostGIS 扩展',
    hint: '该库未启用空间能力。请由库管理员执行 CREATE EXTENSION postgis; 后再连接。纯属性表仍可浏览。'
  },
  PERMISSION_DENIED: {
    title: '权限不足',
    hint: '当前 role 缺少该对象的 SELECT / INSERT 权限。工具已按只读方式处理，写入口会被禁用。'
  },
  RELATION_MISSING: {
    title: '表或视图不存在',
    hint: '对象可能已被删除或改名。点「刷新」重新读取对象树；也可能是 schema 选错了。'
  },
  TIMEOUT: {
    title: '查询超时',
    hint: '表较大或 WHERE 条件无法走索引。请缩小条件、加索引，或改用服务端分页。'
  },
  SQL_ERROR: {
    title: 'SQL 执行失败',
    hint: '检查 WHERE 表达式是否符合本工具支持的安全子集（字段名 运算符 值，用 AND / OR 连接）。'
  },
  FILE_ERROR: {
    title: '文件读写失败',
    hint: '确认文件存在、未被其他程序占用，且当前账号有读权限。'
  },
  UNKNOWN: {
    title: '操作失败',
    hint: '可在开发者工具（Ctrl+Shift+I）里查看完整堆栈，或把错误信息贴给开发者。'
  }
}

function pick(err) {
  const code = String(err && err.code ? err.code : '').toUpperCase()
  const msg = String((err && err.message) || err || '')
  const low = msg.toLowerCase()

  if (code === '28P01' || /password authentication failed|no password supplied|password authentication/i.test(low)) return 'AUTH_FAILED'
  if (code === '3D000' || /database ".*" does not exist/i.test(low)) return 'DB_NOT_FOUND'
  if (code === 'ECONNREFUSED' || /econnrefused|connection refused/i.test(low)) return 'PORT_REFUSED'
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN' || code === 'ETIMEDOUT' || code === 'EHOSTUNREACH' ||
      /getaddrinfo|enotfound|etimedout|ehostunreach|timeout expired|connection terminated due to connection timeout/i.test(low)) return 'HOST_UNREACHABLE'
  if (code === '42501' || /permission denied/i.test(low)) return 'PERMISSION_DENIED'
  if (code === '42P01' || /relation ".*" does not exist/i.test(low)) return 'RELATION_MISSING'
  if (code === '42883' || /type "geometry" does not exist|function st_\w+ does not exist|postgis/i.test(low)) {
    if (/postgis|geometry|st_/i.test(low)) return 'POSTGIS_MISSING'
  }
  if (code === '57014' || /statement timeout|canceling statement/i.test(low)) return 'TIMEOUT'
  if (code === 'ENOENT' || /no such file or directory/i.test(low)) return 'FILE_ERROR'
  if (/^42|^22|^23|^0A/.test(code) || /syntax error|invalid input|column .* does not exist/i.test(low)) return 'SQL_ERROR'
  return 'UNKNOWN'
}

/** 统一错误返回结构，渲染层只需展示 message + hint。 */
function fail(err, context) {
  const key = pick(err)
  const meta = CATALOG[key]
  const detail = String((err && err.message) || err || '未知错误')
  return {
    ok: false,
    code: key,
    title: meta.title,
    message: (context ? context + '：' : '') + detail,
    hint: meta.hint
  }
}

module.exports = { fail, CATALOG }
