// Pruebas de la carga masiva (sql/11), los KPIs (sql/12) y el endpoint GET /hr/kpis.
// Usan la BD de backend/.env. Todo lo que escribe va dentro de transacciones con ROLLBACK:
// la base queda igual que antes de correrlas.
// Uso (desde la raíz): npm run test:kpis   (compila el backend y ejecuta este archivo)
const { test, describe, before, after } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { spawn } = require('node:child_process')
const { Client } = require('pg')

const root = path.join(__dirname, '..', '..')
const envFile = path.join(__dirname, '..', '.env')
if (fs.existsSync(envFile)) process.loadEnvFile(envFile)

const MARK = '%@carga.lesgo.cl'
const sqlFile = name => fs.readFileSync(path.join(root, 'sql', name), 'utf8')
// Los scripts traen BEGIN/COMMIT propios; se quitan para ejecutarlos dentro de la transacción de la prueba.
const withoutTx = sql => sql.replace(/^\s*BEGIN;\s*$/m, '').replace(/^\s*COMMIT;\s*$/m, '')

function rutIsValid(value) {
  const match = /^(\d{7,8})-([\dK])$/.exec(value)
  if (!match) return false
  let sum = 0
  Array.from(match[1]).reverse().forEach((digit, index) => { sum += Number(digit) * (2 + index % 6) })
  const remainder = 11 - sum % 11
  return match[2] === (remainder === 11 ? '0' : remainder === 10 ? 'K' : String(remainder))
}

function weekdaysBetween(from, to) {
  let count = 0
  for (let day = new Date(`${from}T00:00:00Z`); day <= new Date(`${to}T00:00:00Z`); day.setUTCDate(day.getUTCDate() + 1)) {
    const dow = day.getUTCDay()
    if (dow !== 0 && dow !== 6) count++
  }
  return count
}

let db
before(async () => {
  db = new Client({ ssl: process.env.PGSSLMODE === 'disable' ? false : { rejectUnauthorized: true } })
  await db.connect()
  // DATE como texto, igual que el backend.
  require('pg').types.setTypeParser(1082, value => value)
})
after(async () => { await db?.end() })

const one = async (sql, params) => (await db.query(sql, params)).rows[0]
const all = async (sql, params) => (await db.query(sql, params)).rows

async function inRollback(work) {
  await db.query('BEGIN')
  try { return await work() } finally { await db.query('ROLLBACK') }
}

describe('Carga masiva en rrhh.empleado (tabla crítica)', () => {
  test('hay al menos 100 empleados cargados', async () => {
    const { n } = await one('SELECT count(*)::int n FROM rrhh.empleado WHERE email LIKE $1', [MARK])
    assert.ok(n >= 100, `Se esperaban >= 100 empleados y hay ${n}`)
  })

  test('RUT con dígito verificador válido y sin duplicados', async () => {
    const rows = await all('SELECT rut, email FROM rrhh.empleado WHERE email LIKE $1', [MARK])
    for (const row of rows) assert.ok(rutIsValid(row.rut), `RUT inválido: ${row.rut}`)
    assert.equal(new Set(rows.map(row => row.rut)).size, rows.length)
    assert.equal(new Set(rows.map(row => row.email)).size, rows.length)
  })

  test('cada empleado cargado tiene exactamente un contrato con cargo y sueldo válido', async () => {
    const bad = await all(
      `SELECT e.id_empleado, count(DISTINCT c.id_contrato) contratos, count(cc.id_cargo) cargos, min(c.sueldo_base) sueldo
       FROM rrhh.empleado e
       LEFT JOIN rrhh.contrato c USING (id_empleado)
       LEFT JOIN rrhh.contrato_cargo cc USING (id_contrato)
       WHERE e.email LIKE $1
       GROUP BY e.id_empleado
       HAVING count(DISTINCT c.id_contrato) <> 1 OR count(cc.id_cargo) <> 1 OR min(c.sueldo_base) <= 0
          OR bool_or(c.fecha_inicio <> e.fecha_ingreso)`, [MARK])
    assert.deepEqual(bad, [])
  })

  test('estado coherente: inactivo ⇔ contrato finalizado ⇔ desvinculación finalizada', async () => {
    const bad = await all(
      `SELECT e.id_empleado, e.estado, c.estado contrato, d.estado desvinculacion
       FROM rrhh.empleado e
       JOIN rrhh.contrato c USING (id_empleado)
       LEFT JOIN rrhh.desvinculacion d ON d.id_empleado = e.id_empleado
       WHERE e.email LIKE $1
         AND NOT ((e.estado = 'inactivo' AND c.estado = 'finalizado' AND d.estado = 'Finalizado' AND d.fecha_efectiva = c.fecha_fin)
               OR (e.estado = 'activo' AND c.estado = 'activo' AND d.id_desvinculacion IS NULL))`, [MARK])
    assert.deepEqual(bad, [])
    const { inactivos } = await one(`SELECT count(*)::int inactivos FROM rrhh.empleado WHERE email LIKE $1 AND estado = 'inactivo'`, [MARK])
    assert.ok(inactivos > 0, 'La carga incluye egresos para medir rotación')
  })

  test('solicitudes de ausencia coherentes con el período laboral', async () => {
    const bad = await all(
      `SELECT s.id_solicitud FROM rrhh.solicitud_ausencia s JOIN rrhh.empleado e USING (id_empleado)
       LEFT JOIN rrhh.desvinculacion d ON d.id_empleado = e.id_empleado
       WHERE e.email LIKE $1
         AND (s.fecha_fin < s.fecha_inicio
           OR s.dias_solicitados <> (s.fecha_fin - s.fecha_inicio + 1)
           OR (s.estado <> 'pendiente' AND (s.fecha_inicio < e.fecha_ingreso OR s.fecha_decision IS NULL))
           OR (d.fecha_efectiva IS NOT NULL AND s.fecha_fin >= d.fecha_efectiva))`, [MARK])
    assert.deepEqual(bad, [])
  })

  test('no afecta a los otros módulos: los empleados cargados no tienen usuario, roles ni liquidaciones', async () => {
    const row = await one(
      `SELECT (SELECT count(*) FROM rrhh.usuario u JOIN rrhh.empleado e USING (id_empleado) WHERE e.email LIKE $1)::int usuarios,
              (SELECT count(*) FROM rrhh.empleado_rol r JOIN rrhh.empleado e USING (id_empleado) WHERE e.email LIKE $1)::int roles,
              (SELECT count(*) FROM rrhh.liquidacion l JOIN rrhh.empleado e USING (id_empleado) WHERE e.email LIKE $1)::int liquidaciones`, [MARK])
    assert.deepEqual(row, { usuarios: 0, roles: 0, liquidaciones: 0 })
  })

  test('el script de carga es idempotente (una segunda ejecución no duplica)', async () => {
    const before = await one('SELECT count(*)::int n FROM rrhh.empleado')
    await inRollback(async () => {
      await db.query(withoutTx(sqlFile('11_carga_masiva_empleados.sql')))
      const afterRun = await one('SELECT count(*)::int n FROM rrhh.empleado')
      assert.equal(afterRun.n, before.n)
    })
  })

  test('el script de reversión elimina solo los datos de la carga', async () => {
    const otros = await one(`SELECT count(*)::int n FROM rrhh.empleado WHERE email NOT LIKE $1 OR email IS NULL`, [MARK])
    await inRollback(async () => {
      await db.query(withoutTx(sqlFile('11b_revertir_carga_masiva.sql')))
      const row = await one(
        `SELECT (SELECT count(*) FROM rrhh.empleado WHERE email LIKE $1)::int cargados,
                (SELECT count(*) FROM rrhh.postulante WHERE email LIKE $1)::int postulantes,
                (SELECT count(*) FROM rrhh.empleado WHERE email NOT LIKE $1 OR email IS NULL)::int otros`, [MARK])
      assert.deepEqual(row, { cargados: 0, postulantes: 0, otros: otros.n })
    })
    const { n } = await one('SELECT count(*)::int n FROM rrhh.empleado WHERE email LIKE $1', [MARK])
    assert.ok(n >= 100, 'La reversión de prueba no se confirmó')
  })
})

describe('KPIs definidos y vinculados a los datos del módulo', () => {
  test('catálogo con KPIs estratégicos y tácticos, cada uno con fórmula y fuente', async () => {
    const rows = await all('SELECT * FROM rrhh.kpi_definicion')
    assert.ok(rows.length >= 10)
    assert.ok(rows.filter(row => row.nivel === 'estrategico').length >= 4)
    assert.ok(rows.filter(row => row.nivel === 'tactico').length >= 4)
    for (const row of rows) {
      assert.ok(row.formula && row.fuente && row.descripcion, row.codigo)
      if (row.sentido !== 'informativo') assert.ok(row.meta !== null, `${row.codigo} necesita meta`)
    }
  })

  test('cada KPI del catálogo tiene un valor calculado', async () => {
    const defs = await one('SELECT count(*)::int n FROM rrhh.kpi_definicion')
    const rows = await all('SELECT codigo, valor FROM rrhh.vw_kpi_valores')
    assert.equal(rows.length, defs.n)
    for (const row of rows) assert.ok(Number.isFinite(Number(row.valor)), row.codigo)
  })

  test('los valores coinciden con los datos de origen', async () => {
    const kpi = Object.fromEntries((await all('SELECT codigo, valor FROM rrhh.vw_kpi_valores')).map(row => [row.codigo, Number(row.valor)]))
    const raw = await one(
      `SELECT (SELECT count(*) FROM rrhh.empleado WHERE estado = 'activo')::int dotacion,
              (SELECT COALESCE(sum(sueldo_base), 0) FROM rrhh.contrato WHERE estado = 'activo')::numeric costo,
              (SELECT count(*) FROM rrhh.solicitud_ausencia WHERE estado = 'pendiente')::int pendientes,
              (SELECT count(*) FROM rrhh.liquidacion WHERE estado_aprobacion = 'pendiente')::int liquidaciones,
              (SELECT count(*) FROM rrhh.postulante WHERE estado IN ('Recibido', 'En revisión', 'Entrevista'))::int postulantes`)
    assert.equal(kpi.DOTACION_ACTIVA, raw.dotacion)
    assert.equal(kpi.COSTO_NOMINA_MENSUAL, Number(raw.costo))
    assert.equal(kpi.SOLICITUDES_PENDIENTES, raw.pendientes)
    assert.equal(kpi.LIQUIDACIONES_PENDIENTES, raw.liquidaciones)
    assert.equal(kpi.POSTULANTES_EN_PROCESO, raw.postulantes)
    for (const code of ['ROTACION_ANUAL', 'RETENCION_NUEVOS', 'AUSENTISMO_MES', 'TASA_APROBACION', 'EFECTIVIDAD_SELECCION']) {
      assert.ok(kpi[code] >= 0 && kpi[code] <= 100, `${code} debe ser un porcentaje: ${kpi[code]}`)
    }
  })

  test('cumple_meta respeta el sentido de cada indicador', async () => {
    for (const row of await all('SELECT codigo, valor, meta, sentido, cumple_meta FROM rrhh.vw_kpi_valores')) {
      const value = Number(row.valor), target = row.meta === null ? null : Number(row.meta)
      const expected = row.sentido === 'informativo' || target === null ? null : row.sentido === 'menor_mejor' ? value <= target : value >= target
      assert.equal(row.cumple_meta, expected, row.codigo)
    }
  })

  test('días hábiles: lunes a viernes', async () => {
    const { a, b, c } = await one(`SELECT rrhh.dias_habiles('2026-12-01', '2026-12-31') a, rrhh.dias_habiles('2026-12-05', '2026-12-06') b, rrhh.dias_habiles('2026-12-07', '2026-12-07') c`)
    assert.deepEqual([a, b, c], [weekdaysBetween('2026-12-01', '2026-12-31'), 0, 1])
  })

  test('la dotación del mes en curso suma lo mismo que la dimensión empleado', async () => {
    const { vista } = await one(`SELECT sum(dotacion_fin)::int vista FROM rrhh.vw_kpi_dotacion_mensual WHERE mes = date_trunc('month', (now() AT TIME ZONE 'America/Santiago'))::date`)
    const { dim } = await one(
      `SELECT count(*)::int dim FROM rrhh.vw_kpi_empleado
       WHERE fecha_ingreso <= (date_trunc('month', (now() AT TIME ZONE 'America/Santiago')) + interval '1 month - 1 day')::date
         AND (fecha_egreso IS NULL OR fecha_egreso > (date_trunc('month', (now() AT TIME ZONE 'America/Santiago')) + interval '1 month - 1 day')::date)`)
    assert.equal(vista, dim)
  })

  test('el ausentismo cuenta los días hábiles de licencias aprobadas y excluye vacaciones y rechazos', async () => {
    const rows = await all(
      `SELECT s.fecha_inicio, s.fecha_fin FROM rrhh.solicitud_ausencia s JOIN rrhh.tipo_ausencia t USING (id_tipo_ausencia)
       WHERE s.estado IN ('aprobada', 'en_curso', 'finalizada') AND lower(t.nombre) <> 'vacaciones'`)
    const expected = rows.reduce((sum, row) => sum + weekdaysBetween(row.fecha_inicio, row.fecha_fin), 0)
    const { total } = await one('SELECT COALESCE(sum(dias_habiles_ausencia), 0)::int total FROM rrhh.vw_kpi_ausentismo_mensual WHERE NOT es_vacaciones')
    assert.equal(total, expected)
  })

  test('los KPIs reaccionan a nuevos registros del módulo (licencia, solicitud pendiente, egreso)', async () => {
    await inRollback(async () => {
      const kpi = async () => Object.fromEntries((await all('SELECT codigo, valor, detalle FROM rrhh.vw_kpi_valores')).map(row => [row.codigo, row]))
      const before = await kpi()
      const ref = await one(`SELECT (date_trunc('month', now() AT TIME ZONE 'America/Santiago') - interval '1 month')::date mes_cerrado, (now() AT TIME ZONE 'America/Santiago')::date hoy`)
      const { id_empleado } = await one(
        `INSERT INTO rrhh.empleado (rut, nombre, apellido, fecha_ingreso, estado, email)
         VALUES ('29999999-8', 'Prueba', 'KPI', DATE '2024-01-01', 'activo', 'prueba.kpi@test.invalid') RETURNING id_empleado`)
      const { id_tipo_ausencia: licencia } = await one(`SELECT id_tipo_ausencia FROM rrhh.tipo_ausencia WHERE nombre = 'Licencia Médica'`)
      // Licencia aprobada de lunes a viernes dentro del último mes cerrado: suma 5 días hábiles.
      const { lunes } = await one(`SELECT ($1::date + ((8 - extract(isodow FROM $1::date)::int) % 7))::date lunes`, [ref.mes_cerrado])
      await db.query(
        `INSERT INTO rrhh.solicitud_ausencia (id_empleado, id_tipo_ausencia, fecha_inicio, fecha_fin, dias_solicitados, estado, fecha_decision)
         VALUES ($1, $2, $3::date, $3::date + 4, 5, 'finalizada', now()), ($1, $2, $4::date + 20, $4::date + 20, 1, 'pendiente', NULL)`,
        [id_empleado, licencia, lunes, ref.hoy])
      let after = await kpi()
      const diasAusencia = row => Number(/^(\d+) días de ausencia/.exec(row.detalle)[1])
      assert.equal(diasAusencia(after.AUSENTISMO_MES), diasAusencia(before.AUSENTISMO_MES) + 5)
      assert.equal(Number(after.SOLICITUDES_PENDIENTES.valor), Number(before.SOLICITUDES_PENDIENTES.valor) + 1)
      assert.equal(Number(after.DOTACION_ACTIVA.valor), Number(before.DOTACION_ACTIVA.valor) + 1)
      // Egreso hoy: baja la dotación y sube la rotación anual.
      await db.query(`UPDATE rrhh.empleado SET estado = 'inactivo' WHERE id_empleado = $1`, [id_empleado])
      await db.query(`INSERT INTO rrhh.desvinculacion (id_empleado, motivo, fecha_efectiva, estado) VALUES ($1, 'Renuncia', $2, 'Finalizado')`, [id_empleado, ref.hoy])
      after = await kpi()
      assert.equal(Number(after.DOTACION_ACTIVA.valor), Number(before.DOTACION_ACTIVA.valor))
      assert.ok(Number(after.ROTACION_ANUAL.valor) > Number(before.ROTACION_ANUAL.valor))
    })
  })

  test('las vistas para Power BI existen y devuelven datos', async () => {
    for (const view of ['vw_kpi_empleado', 'vw_kpi_mes', 'vw_kpi_dotacion_mensual', 'vw_kpi_ausentismo_mensual', 'vw_kpi_solicitudes', 'vw_kpi_postulantes', 'vw_kpi_valores']) {
      const { n } = await one(`SELECT count(*)::int n FROM rrhh.${view}`)
      assert.ok(n > 0, `${view} está vacía`)
    }
    const { n } = await one(`SELECT count(*)::int n FROM rrhh.vw_kpi_mes WHERE cerrado`)
    assert.ok(n >= 12, 'Hay al menos 12 meses cerrados para la tendencia anual')
  })
})

describe('Endpoint GET /hr/kpis', () => {
  const port = 3110
  const base = `http://localhost:${port}`
  const secret = 'kpi-test-secret'
  let server

  function sign(payload) {
    const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
    const body = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ ...payload, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 600 })}`
    return `${body}.${crypto.createHmac('sha256', secret).update(body).digest('base64url')}`
  }

  async function call(pathname, token) {
    const response = await fetch(base + pathname, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
    return { status: response.status, body: await response.json() }
  }

  before(async () => {
    const entry = path.join(root, 'backend', 'dist', 'main.js')
    assert.ok(fs.existsSync(entry), 'Compila el backend antes (npm run build --workspace backend)')
    server = spawn(process.execPath, [entry], { cwd: path.join(root, 'backend'), env: { ...process.env, PORT: String(port), JWT_SECRET: secret }, stdio: ['ignore', 'ignore', 'inherit'] })
    for (let i = 0; i < 100; i++) {
      try { await fetch(base); return } catch { await new Promise(resolve => setTimeout(resolve, 100)) }
    }
    throw new Error('El backend no inició')
  })
  after(() => server?.kill())

  test('sin sesión responde 401', async () => {
    assert.equal((await call('/hr/kpis')).status, 401)
  })

  test('un usuario sin rol de jefatura recibe 403', async t => {
    const user = await one(
      `SELECT u.id_empleado FROM rrhh.usuario u WHERE u.estado = 'activo'
         AND NOT EXISTS (SELECT 1 FROM rrhh.empleado_rol er JOIN rrhh.rol r USING (id_rol)
                         WHERE er.id_empleado = u.id_empleado AND r.nombre IN ('Administrador', 'Jefe RRHH'))
       LIMIT 1`)
    if (!user) { t.skip('No hay usuarios sin jefatura en la BD'); return }
    const { status } = await call('/hr/kpis', sign({ sub: user.id_empleado, source: 'db' }))
    assert.equal(status, 403)
  })

  test('el Administrador obtiene los KPIs y coinciden con la vista', async () => {
    const login = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }) })
    const { accessToken } = await login.json()
    const { status, body } = await call('/hr/kpis', accessToken)
    assert.equal(status, 200, JSON.stringify(body))
    const view = await all('SELECT codigo, valor FROM rrhh.vw_kpi_valores')
    assert.equal(body.kpis.length, view.length)
    for (const row of view) assert.equal(body.kpis.find(item => item.code === row.codigo)?.value, Number(row.valor), row.codigo)
    assert.ok(body.kpis.some(item => item.level === 'estrategico') && body.kpis.some(item => item.level === 'tactico'))
    assert.equal(body.monthly.length, 13, '12 meses cerrados + mes en curso')
    for (const month of body.monthly) assert.match(month.period, /^\d{4}-\d{2}$/)
    assert.ok(body.departments.length >= 5)
    assert.equal(body.departments.reduce((sum, row) => sum + row.headcount, 0), body.monthly[body.monthly.length - 2].headcount)
  })
})
