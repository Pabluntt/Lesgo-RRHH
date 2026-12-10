import { useEffect, useState } from 'react'
import { getKpis, KpiDashboard, KpiMonth, KpiValue } from './api'

// Indicadores de RRHH. Vista estratégica (gerencia, tendencia anual) y táctica (operación mensual).
// Los valores vienen de las vistas rrhh.vw_kpi_* (sql/12_kpis_vistas.sql); las mismas vistas alimentan Power BI.

type Level = 'estrategico' | 'tactico'

const clp = new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 })
const num = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 2 })

export function formatKpi(value: number, unit: KpiValue['unit']) {
  switch (unit) {
    case 'porcentaje': return `${num.format(value)} %`
    case 'clp': return clp.format(value)
    case 'dias': return `${num.format(value)} días`
    case 'anios': return `${num.format(value)} años`
    case 'horas': return `${num.format(value)} h`
    default: return num.format(value)
  }
}

function targetLabel(kpi: KpiValue) {
  if (kpi.target === null || kpi.direction === 'informativo') return 'Indicador informativo'
  return `Meta ${kpi.direction === 'menor_mejor' ? '≤' : '≥'} ${formatKpi(kpi.target, kpi.unit)}`
}

function KpiTile({ kpi }: { kpi: KpiValue }) {
  const state = kpi.meetsTarget === null ? null : kpi.meetsTarget
  return <div className="kpi-tile" title={`${kpi.description}\nFórmula: ${kpi.formula}\nFuente: ${kpi.source}`}>
    <p className="kpi-name">{kpi.name}</p>
    <div className="kpi-value">{formatKpi(kpi.value, kpi.unit)}</div>
    <div className="kpi-foot">
      <span className="kpi-target">{targetLabel(kpi)}</span>
      {state !== null && <span className={`status-badge ${state ? 'status-good' : 'status-warning'}`}>{state ? '✓ Cumple' : '! Fuera de meta'}</span>}
    </div>
    {kpi.detail && <small className="kpi-detail">{kpi.detail}</small>}
  </div>
}

// Barras de una sola serie: sin leyenda, valor en tooltip al pasar el mouse y etiqueta solo en el último mes.
function MonthlyBars({ title, caption, data, pick, format, target }: {
  title: string; caption: string; data: KpiMonth[]; pick: (row: KpiMonth) => number; format: (value: number) => string; target?: number
}) {
  const values = data.map(pick)
  const max = Math.max(...values, target ?? 0) || 1
  return <section className="data-card kpi-chart">
    <div className="data-card-heading"><div><h2>{title}</h2><p>{caption}</p></div></div>
    <div className="kpi-bars" role="img" aria-label={`${title}. Último mes: ${format(values[values.length - 1] ?? 0)}`}>
      {(target === undefined || target < max) && <span className="kpi-axis-max">{format(max)}</span>}
      {target !== undefined && <div className="kpi-target-line" style={{ bottom: `${(target / max) * 100}%` }}><span>Meta {format(target)}</span></div>}
      {data.map((row, index) => {
        const value = values[index]
        const last = index === data.length - 1
        return <div className="kpi-bar-slot" key={row.period} tabIndex={0} data-tip={`${row.period}: ${format(value)}`}>
          {last && <span className="kpi-bar-label">{format(value)}</span>}
          <div className="kpi-bar" style={{ height: `${Math.max((value / max) * 100, value > 0 ? 1.5 : 0)}%` }} />
        </div>
      })}
    </div>
    <div className="kpi-bars-x">{data.map((row, index) => <span key={row.period}>{index % 2 === data.length % 2 ? row.period.slice(2) : ''}</span>)}</div>
  </section>
}

export default function KpisView({ token }: { token: string }) {
  const [data, setData] = useState<KpiDashboard | null>(null)
  const [error, setError] = useState('')
  const [level, setLevel] = useState<Level>('estrategico')
  const [showTable, setShowTable] = useState(false)

  useEffect(() => {
    getKpis(token).then(setData).catch(e => setError(e instanceof Error ? e.message : 'No se pudieron cargar los indicadores'))
  }, [token])

  if (error) return <div className="alert alert-error">{error}</div>
  if (!data) return <div className="data-card"><div className="data-card-heading"><p>Calculando indicadores…</p></div></div>

  const kpis = data.kpis.filter(item => item.level === level)
  const closed = data.monthly.slice(0, -1) // el mes en curso aún no cierra

  return <>
    <div className="kpi-toolbar">
      <div className="user-admin-tabs" role="tablist">
        <button role="tab" aria-selected={level === 'estrategico'} className={level === 'estrategico' ? 'active' : ''} onClick={() => setLevel('estrategico')}>Vista estratégica</button>
        <button role="tab" aria-selected={level === 'tactico'} className={level === 'tactico' ? 'active' : ''} onClick={() => setLevel('tactico')}>Vista táctica</button>
      </div>
      <span className="soft-chip">Calculado al {data.calculatedAt}</span>
    </div>

    <div className="kpi-grid">{kpis.map(kpi => <KpiTile key={kpi.code} kpi={kpi} />)}</div>

    {level === 'estrategico' ? <div className="kpi-charts">
      <MonthlyBars title="Dotación al cierre de cada mes" caption="Personas activas, últimos 12 meses" data={data.monthly} pick={row => row.headcount} format={value => num.format(Math.round(value))} />
      <MonthlyBars title="Costo de nómina mensual" caption="Suma de sueldos base vigentes, en millones de CLP" data={data.monthly} pick={row => row.payrollCost / 1_000_000} format={value => `${num.format(Math.round(value * 10) / 10)} MM`} />
    </div> : <div className="kpi-charts">
      <MonthlyBars title="Tasa de ausentismo mensual" caption="Licencias y permisos sobre días hábiles disponibles (meses cerrados)" data={closed} pick={row => row.absenteeismRate} format={value => `${num.format(Math.round(value * 100) / 100)} %`} target={data.kpis.find(item => item.code === 'AUSENTISMO_MES')?.target ?? undefined} />
      <MonthlyBars title="Rotación mensual" caption="Egresos sobre dotación promedio del mes (meses cerrados)" data={closed} pick={row => row.turnoverRate} format={value => `${num.format(Math.round(value * 100) / 100)} %`} />
    </div>}

    <section className="data-card">
      <div className="data-card-heading"><div><h2>Indicadores por departamento</h2><p>Último mes cerrado; egresos de los últimos 12 meses</p></div></div>
      <div className="table-scroll"><table><thead><tr><th>DEPARTAMENTO</th><th>DOTACIÓN</th>{level === 'estrategico' ? <><th>COSTO NÓMINA</th><th>EGRESOS 12 M</th></> : <th>AUSENTISMO</th>}</tr></thead>
        <tbody>{data.departments.map(row => <tr key={row.department}><td>{row.department}</td><td>{row.headcount}</td>{level === 'estrategico' ? <><td>{clp.format(row.payrollCost)}</td><td>{row.exits12m}</td></> : <td>{num.format(row.absenteeismRate)} %</td>}</tr>)}</tbody>
      </table></div>
    </section>

    <section className="data-card">
      <div className="data-card-heading"><div><h2>Serie mensual</h2><p>Datos de los gráficos en formato tabla</p></div><button className="text-button" onClick={() => setShowTable(value => !value)}>{showTable ? 'Ocultar tabla' : 'Ver tabla'}</button></div>
      {showTable && <div className="table-scroll"><table><thead><tr><th>MES</th><th>DOTACIÓN</th><th>INGRESOS</th><th>EGRESOS</th><th>ROTACIÓN</th><th>AUSENTISMO</th><th>COSTO NÓMINA</th></tr></thead>
        <tbody>{data.monthly.map(row => <tr key={row.period}><td>{row.period}</td><td>{row.headcount}</td><td>{row.hires}</td><td>{row.exits}</td><td>{num.format(row.turnoverRate)} %</td><td>{num.format(row.absenteeismRate)} %</td><td>{clp.format(row.payrollCost)}</td></tr>)}</tbody>
      </table></div>}
    </section>

    <section className="data-card">
      <div className="data-card-heading"><div><h2>Definición de los indicadores</h2><p>Catálogo rrhh.kpi_definicion</p></div></div>
      <div className="table-scroll"><table className="kpi-def-table"><thead><tr><th>INDICADOR</th><th>FÓRMULA</th><th>META</th><th>FRECUENCIA</th><th>FUENTE</th></tr></thead>
        <tbody>{kpis.map(kpi => <tr key={kpi.code}><td><b>{kpi.name}</b><small className="table-secondary">{kpi.description}</small></td><td>{kpi.formula}</td><td>{targetLabel(kpi)}</td><td>{kpi.frequency}</td><td>{kpi.source}</td></tr>)}</tbody>
      </table></div>
    </section>
  </>
}
