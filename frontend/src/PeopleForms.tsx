import { FormEvent, useEffect, useRef, useState } from 'react'
import { Employee, createContract, createEmployee, createUser, getJobCatalog, JobCatalogItem, request } from './api'

type Props = { token: string; onSaved: () => Promise<void> }

function useSubmit(token: string, path: string, onSaved: () => Promise<void>, create?: (body: object) => Promise<unknown>) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  async function submit(event: FormEvent<HTMLFormElement>, body?: object) {
    event.preventDefault()
    const form = event.currentTarget
    setBusy(true); setError(''); setSuccess('')
    try {
      const values = body ?? Object.fromEntries(new FormData(form))
      if (create) await create(values)
      else await request(path, token, { method: 'POST', body: JSON.stringify(values) })
      await onSaved()
      form.reset()
      setSuccess('Guardado correctamente.')
    } catch (error) {
      setError(error instanceof Error ? error.message : 'No se pudo guardar')
    } finally { setBusy(false) }
  }
  return { busy, error, success, submit }
}

export function EmployeeForm({ token, onSaved }: Props) {
  const state = useSubmit(token, '/hr/employees', onSaved, body => createEmployee(token, body))
  return <form className="people-form data-card" onSubmit={event => state.submit(event)}>
    <h2>Registrar empleado</h2>
    <p>Registra los datos de la persona. La cuenta de acceso se puede crear después, por separado.</p>
    <div className="form-fields-grid">
      <label>Nombre<input name="name" required maxLength={100} autoComplete="given-name" /></label>
      <label>Apellido<input name="surname" required maxLength={100} autoComplete="family-name" /></label>
      <label>RUT<input name="rut" placeholder="12345678-5" required maxLength={15} /></label>
      <label>Correo de contacto<input name="email" type="email" required maxLength={150} autoComplete="email" /></label>
      <label>Teléfono<input name="phone" type="tel" maxLength={30} autoComplete="tel" /></label>
      <label>Fecha de nacimiento<input name="birthDate" type="date" max={new Date().toISOString().slice(0, 10)} /></label>
      <label className="form-field-wide">Dirección<input name="address" maxLength={255} autoComplete="street-address" /></label>
      <label>Fecha de ingreso<input name="hireDate" type="date" defaultValue={new Date().toISOString().slice(0, 10)} required /></label>
    </div>
    <FormStatus {...state} />
    <button className="primary-button" disabled={state.busy}>Registrar empleado</button>
  </form>
}

export function UserForm({ token, roles, employees, onSaved }: Props & { roles: string[]; employees: Employee[] }) {
  const state = useSubmit(token, '/hr/users', onSaved, body => createUser(token, body))
  const eligible = employees.filter(employee => !employee.hasUser)
  const [moduleFilter,setModuleFilter]=useState('compras')
  const moduleRoles:Record<string,string[]>={compras:['JEFE_COMPRAS','ANALISTA_COMPRAS','ASISTENTE_COMPRAS'],inventario:['JEFE_BODEGA','OPERADOR_BODEGA','CONSULTA_BODEGA'],ventas:['JEFE_VENTAS','ANALISTA_VENTAS','ASISTENTE_VENTAS'],crm:['CRM_ADMIN','CRM_EJECUTIVO','CRM_ANALISTA'],rrhh:['Jefe RRHH','Jefe(a) RRHH','Jefe(a) de RRHH','Analista RRHH','Analista de RRHH','Asistente RRHH','Coordinador','Analista','Asistente','Supervisor'],logistica:['LOG_COORDINADOR','LOG_DESPACHO','LOG_RECEPCION'],finanzas:['JEFE_FINANZAS','ANALISTA_FINANZAS','ASISTENTE_FINANZAS','Contador'],postventa:['JEFE_POSTVENTA','ANALISTA_POSTVENTA','ASISTENTE_POSTVENTA']}
  const moduleNames:Record<string,string>={compras:'Compras',inventario:'Inventario',ventas:'e-Commerce y Ventas',crm:'CRM',rrhh:'Recursos Humanos',logistica:'Logística',finanzas:'Finanzas',postventa:'Postventa'}
  const availableRoles=roles.filter(role=>moduleRoles[moduleFilter]?.includes(role))
  return <form className="people-form data-card" onSubmit={event => state.submit(event)}>
    <h2>Crear usuario de acceso</h2>
    <p>Asocia una cuenta a un empleado ya registrado. El correo de acceso será el correo de contacto del empleado.</p>
    {eligible.length ? <>
    <label>Empleado<select name="employeeId" required defaultValue=""><option value="" disabled>Selecciona un empleado</option>{eligible.map(employee => <option value={employee.id} key={employee.id}>{employee.name} · {employee.email}</option>)}</select></label>
    <label>Contraseña inicial<input name="password" type="password" required minLength={8} maxLength={72} autoComplete="new-password" /></label>
    <label>Módulo<select value={moduleFilter} onChange={event=>setModuleFilter(event.target.value)}>{Object.entries(moduleNames).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
    <label>Rol<select name="role" required defaultValue=""><option value="" disabled>Selecciona un rol</option>{availableRoles.map(role => <option key={role}>{role}</option>)}</select></label>
    <FormStatus {...state} />
    <button className="primary-button" disabled={state.busy}>Crear usuario</button>
    </> : <p className="alert">No hay empleados disponibles para crear un usuario. Registra primero a un empleado o revisa si ya tiene una cuenta.</p>}
  </form>
}

export function ContractForm({ token, employees, onSaved }: Props & { employees: Employee[] }) {
  const state = useSubmit(token, '/hr/contracts', onSaved, body => createContract(token, body))
  const [catalog,setCatalog]=useState<JobCatalogItem[]>([])
  const [moduleFilter,setModuleFilter]=useState('Todos')
  const [cargoIds,setCargoIds]=useState<number[]>([])
  useEffect(()=>{getJobCatalog(token).then(setCatalog).catch(()=>setCatalog([]))},[token])
  const modules=[...new Map(catalog.map(item=>[item.moduleCode,item.department])).entries()]
  const visibleCatalog=moduleFilter==='Todos'?catalog:catalog.filter(item=>item.moduleCode===moduleFilter)
  return <form className="people-form data-card" onSubmit={event => state.submit(event,{...Object.fromEntries(new FormData(event.currentTarget)),cargoIds,salary:Number(new FormData(event.currentTarget).get('salary'))})}>
    <h2>Registrar contrato</h2>
    <p>Asocia las condiciones laborales a un empleado registrado.</p>
    <label>Empleado<select name="employeeId" required defaultValue=""><option value="" disabled>Selecciona un empleado</option>{employees.map(employee => <option value={employee.id} key={employee.id}>{employee.name} · {employee.rut}</option>)}</select></label>
    <label>Tipo de contrato<select name="type" required defaultValue=""><option value="" disabled>Selecciona un tipo</option><option>Indefinido</option><option>Plazo fijo</option><option>Por obra o faena</option><option>Honorarios</option></select></label>
    <div className="form-fields-grid">
      <label>Fecha de inicio<input name="startDate" type="date" required /></label>
      <label>Fecha de término <small>(opcional para contrato indefinido)</small><input name="endDate" type="date" /></label>
      <label>Jornada<input name="schedule" maxLength={100} placeholder="Ej.: 44 horas semanales" /></label>
      <label>Período de pago<select name="payPeriod" defaultValue=""><option value="">Selecciona</option><option>Mensual</option><option>Quincenal</option><option>Semanal</option></select></label>
    </div>
    <div className="contract-role-picker"><div className="data-card-heading"><div><h3>Cargos del contrato</h3><p>Los cargos existentes se obtienen desde departamento → cargo y se vinculan mediante contrato_cargo.</p></div></div>
      <label>Filtrar por módulo<select value={moduleFilter} onChange={event=>setModuleFilter(event.target.value)}><option>Todos</option>{modules.map(([code,name])=><option value={code} key={code}>{name}</option>)}</select></label>
      {visibleCatalog.map(cargo=><label className="cargo-select" key={cargo.id}><input type="checkbox" checked={cargoIds.includes(cargo.id)} onChange={event=>setCargoIds(current=>event.target.checked?[...current,cargo.id]:current.filter(id=>id!==cargo.id))}/><b>{cargo.name}</b><span>{cargo.department}</span></label>)}
      <p className="catalog-message">El esquema actual guarda el sueldo total en contrato.sueldo_base; no define tarifas por cargo ni actividades remuneradas.</p>
    </div>
    <label>Sueldo mensual acordado<input name="salary" type="number" min="1" step="1" required/></label>
    <FormStatus {...state} />
    <button className="primary-button" disabled={state.busy || employees.length === 0 || cargoIds.length===0}>Registrar contrato</button>
  </form>
}

export function ProfileForm({ token, employee, onSaved, onLogout }: Props & { employee: Employee; onLogout: () => void }) {
  const state = useSubmit(token, '/hr/profile', onSaved)
  return <main className="onboarding"><form className="people-form data-card" onSubmit={event => state.submit(event)}>
    <h1>Completa tu perfil</h1><p>Hola, {employee.name}. Completa estos datos para acceder al módulo.</p>
    <p>RUT: <strong>{employee.rut}</strong> · Correo: <strong>{employee.email}</strong></p>
    <label>Fecha de nacimiento<input name="birthDate" type="date" required max={new Date().toISOString().slice(0, 10)} /></label>
    <label>Teléfono<input name="phone" type="tel" required maxLength={30} autoComplete="tel" /></label>
    <label>Dirección<input name="address" required maxLength={255} autoComplete="street-address" /></label>
    <FormStatus {...state} /><button className="primary-button" disabled={state.busy}>Guardar y continuar</button>
    <button type="button" className="reject-button" onClick={onLogout}>Cerrar sesión</button>
  </form></main>
}

function daysBetween(start: string, end: string) {
  if (!start || !end || end < start || Date.parse(end) - Date.parse(start) > 366 * 86400000) return 0
  let days = 0
  for (let time = Date.parse(start); time <= Date.parse(end); time += 86400000) {
    if (![0, 6].includes(new Date(time).getUTCDay())) days++
  }
  return days
}

export function VacationForm({ token, employee, onSaved }: Props & { employee: Employee }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const days = daysBetween(start, end)
  const available = employee.vacationDays ?? 0
  const state = useSubmit(token, '/hr/vacations', async () => { await onSaved(); dialog.current?.close(); setStart(''); setEnd('') })
  return <>
    <button className="primary-button" onClick={() => dialog.current?.showModal()}>+ Solicitar vacaciones</button>
    <dialog ref={dialog} className="vacation-dialog" aria-labelledby="vacation-title">
      <form className="people-form" onSubmit={event => state.submit(event, { employeeId: employee.id, startDate: start, endDate: end })}>
        <h2 id="vacation-title">Nueva solicitud de vacaciones</h2>
        <p>Saldo disponible: <strong>{available} días hábiles</strong> (descontadas solicitudes pendientes y aprobadas).</p>
        <label>Inicio<input type="date" required min={new Date().toISOString().slice(0, 10)} value={start} onChange={event => setStart(event.target.value)} /></label>
        <label>Fin<input type="date" required min={start || new Date().toISOString().slice(0, 10)} value={end} onChange={event => setEnd(event.target.value)} /></label>
        <p>Días hábiles solicitados: <strong>{days}</strong>. Calendario de prueba: lunes a viernes, sin feriados.</p>
        {days > available && <p role="alert">La solicitud supera el saldo disponible.</p>}
        <FormStatus {...state} />
        <button className="primary-button" disabled={state.busy || days < 1 || days > available}>Enviar solicitud</button>
        <button className="reject-button" type="button" disabled={state.busy} onClick={() => dialog.current?.close()}>Cancelar</button>
      </form>
    </dialog>
  </>
}

function FormStatus({ error, success }: { error: string; success: string }) {
  return <>{error && <p role="alert" className="alert alert-error">{error}</p>}{success && <p role="status" className="alert alert-success">{success}</p>}</>
}
