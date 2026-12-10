// Ejecuta uno o más scripts SQL contra la BD configurada en backend/.env (no requiere psql).
// Uso (desde la raíz): node backend/scripts/run-sql.cjs sql/11_carga_masiva_empleados.sql sql/12_kpis_vistas.sql
const fs = require('node:fs')
const path = require('node:path')
const { Client } = require('pg')

const envFile = path.join(__dirname, '..', '.env')
if (fs.existsSync(envFile)) process.loadEnvFile(envFile)

async function main() {
  const files = process.argv.slice(2)
  if (!files.length) throw new Error('Indica al menos un archivo .sql')
  const client = new Client({ ssl: process.env.PGSSLMODE === 'disable' ? false : { rejectUnauthorized: true } })
  client.on('notice', notice => console.log(`  NOTICE: ${notice.message}`))
  await client.connect()
  try {
    for (const file of files) {
      console.log(`→ ${file}`)
      await client.query(fs.readFileSync(path.resolve(file), 'utf8'))
    }
    console.log('Listo.')
  } finally {
    await client.end()
  }
}

main().catch(error => { console.error(`Error: ${error.message}`); process.exit(1) })
