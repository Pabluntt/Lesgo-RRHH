// Configura la conexión del dashboard de Power BI con los datos de backend/.env.
//   npm run powerbi:config   → escribe PGHOST y PGDATABASE en el modelo (antes de abrir RRHH_KPIs.pbip)
//   npm run powerbi:limpiar  → los reemplaza por un marcador (antes de hacer commit; el repo es público)
// La contraseña nunca se guarda aquí: Power BI la pide al pulsar "Actualizar" y la recuerda en cada equipo.
const fs = require('node:fs')
const path = require('node:path')

const modelFile = path.join(__dirname, 'RRHH_KPIs.SemanticModel', 'model.bim')
const envFile = path.join(__dirname, '..', 'backend', '.env')
const PLACEHOLDER = 'ejecuta: npm run powerbi:config'
const PARAMS = { PgServidor: 'PGHOST', PgBaseDatos: 'PGDATABASE' }

function main() {
  const clean = process.argv.includes('--limpiar')
  let values
  if (clean) {
    values = { PGHOST: PLACEHOLDER, PGDATABASE: PLACEHOLDER }
  } else {
    if (!fs.existsSync(envFile)) throw new Error('No existe backend/.env (cópialo desde backend/.env.example y complétalo)')
    process.loadEnvFile(envFile)
    values = { PGHOST: process.env.PGHOST, PGDATABASE: process.env.PGDATABASE }
    for (const [key, value] of Object.entries(values)) {
      if (!value) throw new Error(`Falta ${key} en backend/.env`)
      if (/["\r\n]/.test(value)) throw new Error(`${key} contiene caracteres no válidos`)
    }
  }

  const model = JSON.parse(fs.readFileSync(modelFile, 'utf8'))
  for (const [param, envKey] of Object.entries(PARAMS)) {
    const expression = model.model.expressions?.find(item => item.name === param)
    if (!expression) throw new Error(`El modelo no tiene el parámetro ${param}`)
    // Power BI puede guardar la expresión como texto o como arreglo de líneas.
    const current = Array.isArray(expression.expression) ? expression.expression.join('\n') : expression.expression
    const updated = current.replace(/^"[^"]*"/, `"${values[envKey]}"`)
    if (updated === current && !current.startsWith(`"${values[envKey]}"`)) throw new Error(`No se pudo actualizar ${param}`)
    expression.expression = updated
  }
  fs.writeFileSync(modelFile, JSON.stringify(model, null, 2) + '\n', 'utf8')

  console.log(clean
    ? 'Conexión de Power BI limpiada: ya puedes hacer commit de powerbi/.'
    : 'Conexión de Power BI configurada desde backend/.env.\n' +
      'Abre powerbi/RRHH_KPIs.pbip, pulsa "Actualizar" e ingresa PGUSER y PGPASSWORD (pestaña "Base de datos").\n' +
      'Antes de hacer commit de cambios en powerbi/, ejecuta: npm run powerbi:limpiar')
}

try { main() } catch (error) { console.error(`Error: ${error.message}`); process.exit(1) }
