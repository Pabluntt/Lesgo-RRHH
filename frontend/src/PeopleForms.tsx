import { FormEvent, useEffect, useRef, useState } from 'react'
import { Applicant, Employee, createAbsence, createContract, createEmployee, createEmployeeFromApplicant, createUser, getAbsenceTypes, getApplicants, getJobCatalog, JobCatalogItem, request } from './api'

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
  const [mode, setMode] = useState<'new' | 'applicant'>('new')
  const [applicants, setApplicants] = useState<Applicant[]>([])
  const [applicantId, setApplicantId] = useState('')
  const state = useSubmit(token, '/hr/employees', onSaved, body => {
    const values = body as Record<string, unknown>
    const selectedId = Number(values.applicantId)
    delete values.applicantId
    return selectedId ? createEmployeeFromApplicant(token, selectedId, values) : createEmployee(token, values)
  })
  useEffect(() => { getApplicants(token).then(setApplicants).catch(() => setApplicants([])) }, [token])
  const availableApplicants = applicants.filter(item => item.status === 'Seleccionado')
  const selectedApplicant = availableApplicants.find(item => String(item.id) === applicantId)
  return <form className="people-form data-card centered-form" onSubmit={event => state.submit(event, { ...Object.fromEntries(new FormData(event.currentTarget)), ...(mode === 'applicant' ? { applicantId } : {}) })}>
    <h2>Registrar empleado</h2>
    <p>Registra los datos de la persona. La cuenta de acceso se puede crear después, por separado.</p>
    <label>Origen del empleado<select value={mode} onChange={event => { setMode(event.target.value as 'new' | 'applicant'); setApplicantId('') }}><option value="new">Crear empleado desde cero</option><option value="applicant">Desde postulante seleccionado</option></select></label>
    {mode === 'applicant' && <label>Postulante seleccionado<select required value={applicantId} onChange={event => setApplicantId(event.target.value)}><option value="">Selecciona un postulante</option>{availableApplicants.map(item => <option key={item.id} value={item.id}>{item.name} {item.surname} · {item.position}</option>)}</select>{availableApplicants.length === 0 && <small>No hay postulantes seleccionados disponibles.</small>}</label>}
    <div className="form-fields-grid">
      <label>Nombre<input key={`name-${selectedApplicant?.id ?? 'new'}`} name="name" required maxLength={100} autoComplete="given-name" defaultValue={mode === 'applicant' ? selectedApplicant?.name : ''} /></label>
      <label>Apellido<input key={`surname-${selectedApplicant?.id ?? 'new'}`} name="surname" required maxLength={100} autoComplete="family-name" defaultValue={mode === 'applicant' ? selectedApplicant?.surname : ''} /></label>
      <label>RUT<input name="rut" placeholder="12345678-5" required maxLength={15} /></label>
      <label>Correo de contacto<input key={`email-${selectedApplicant?.id ?? 'new'}`} name="email" type="email" required maxLength={150} autoComplete="email" defaultValue={mode === 'applicant' ? selectedApplicant?.email : ''} /></label>
      <label>Teléfono<input key={`phone-${selectedApplicant?.id ?? 'new'}`} name="phone" type="tel" maxLength={30} autoComplete="tel" defaultValue={mode === 'applicant' ? selectedApplicant?.phone : ''} /></label>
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
  const availableCatalog=visibleCatalog.filter(item=>!cargoIds.includes(item.id))
  return <form className="people-form data-card centered-form" onReset={()=>setCargoIds([])} onSubmit={event => state.submit(event,{...Object.fromEntries(new FormData(event.currentTarget)),cargoIds,salary:Number(new FormData(event.currentTarget).get('salary'))})}>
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
    <div className="contract-role-picker"><div className="data-card-heading"><div><h3>Cargos del contrato</h3><p>Selecciona uno o más cargos para este contrato.</p></div></div>
      <label className="cargo-filter"><span>⚲ Filtrar opciones por módulo</span><select value={moduleFilter} onChange={event=>setModuleFilter(event.target.value)}><option value="Todos">Todos los módulos</option>{modules.map(([code,name])=><option value={code} key={code}>{name}</option>)}</select></label>
      <p className="cargo-list-title">Cargos asignados</p>
      {/* Un desplegable por cargo elegido (se puede cambiar o quitar) y uno vacío al final para agregar otro. */}
      {cargoIds.map((id,index)=>{
        const current=catalog.find(item=>item.id===id)
        const options=[...(current?[current]:[]),...availableCatalog]
        return <div className="cargo-row" key={id}>
          <select aria-label={`Cargo ${index+1}`} value={id} onChange={event=>{const next=Number(event.target.value);setCargoIds(list=>list.map(item=>item===id?next:item))}}>
            {!current&&<option value={id}>Cargo #{id}</option>}
            {options.map(cargo=><option key={cargo.id} value={cargo.id}>{cargo.name} · {cargo.department}</option>)}
          </select>
          <button type="button" className="cargo-remove" aria-label={`Quitar ${current?.name??'cargo'}`} onClick={()=>setCargoIds(list=>list.filter(item=>item!==id))}><svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg></button>
        </div>
      })}
      <select aria-label="Agregar cargo" value="" onChange={event=>{const id=Number(event.target.value);if(id)setCargoIds(list=>list.includes(id)?list:[...list,id])}} disabled={!availableCatalog.length}>
        <option value="">{!availableCatalog.length?'No quedan cargos por agregar':cargoIds.length?'＋ Agregar otro cargo':'Selecciona un cargo'}</option>
        {availableCatalog.map(cargo=><option key={cargo.id} value={cargo.id}>{cargo.name} · {cargo.department}</option>)}
      </select>    </div>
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

// Licencias y permisos (todo tipo_ausencia salvo Vacaciones). El backend usa el empleado del token.
export function LeaveForm({ token, onSaved }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [types, setTypes] = useState<{ name: string; requiresDocument: boolean }[]>([])
  const [typesError, setTypesError] = useState('')
  const [type, setType] = useState('')
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const days = daysBetween(start, end)
  const selected = types.find(item => item.name === type)
  const reset = () => { setType(''); setStart(''); setEnd('') }
  const state = useSubmit(token, '/hr/requests', async () => { await onSaved(); dialog.current?.close(); reset() }, body => createAbsence(token, body))
  useEffect(() => { getAbsenceTypes(token).then(list => setTypes(list.filter(item => item.name !== 'Vacaciones'))).catch(e => setTypesError(e instanceof Error ? e.message : 'No se pudieron cargar los tipos de licencia')) }, [token])
  return <>
    <button className="primary-button" onClick={() => dialog.current?.showModal()}>+ Solicitar licencia</button>
    <dialog ref={dialog} className="vacation-dialog" aria-labelledby="leave-title">
      <form className="people-form" onSubmit={event => state.submit(event)}>
        <h2 id="leave-title">Nueva solicitud de licencia o permiso</h2>
        <p>La solicitud quedará pendiente hasta que RRHH la revise.</p>
        {typesError && <p role="alert" className="alert alert-error">{typesError}</p>}
        <label>Tipo<select name="type" required value={type} onChange={event => setType(event.target.value)}><option value="" disabled>Selecciona un tipo</option>{types.map(item => <option key={item.name} value={item.name}>{item.name}</option>)}</select></label>
        {selected?.requiresDocument && <p className="alert">Este tipo requiere documento de respaldo (por ejemplo, certificado médico). Entrégalo a RRHH para que puedan aprobar la solicitud.</p>}
        <div className="form-fields-grid">
          <label>Desde<input name="startDate" type="date" required value={start} onChange={event => setStart(event.target.value)} /></label>
          <label>Hasta<input name="endDate" type="date" required min={start || undefined} value={end} onChange={event => setEnd(event.target.value)} /></label>
        </div>
        <p>Días hábiles: <strong>{days}</strong>. Calendario de prueba: lunes a viernes, sin feriados.</p>
        <label>Motivo<input name="reason" required maxLength={255} placeholder="Ej.: reposo médico por 3 días" /></label>
        <FormStatus {...state} />
        <button className="primary-button" disabled={state.busy || days < 1 || !types.length}>Enviar solicitud</button>
        <button className="reject-button" type="button" disabled={state.busy} onClick={() => dialog.current?.close()}>Cancelar</button>
      </form>
    </dialog>
  </>
}

function FormStatus({ error, success }: { error: string; success: string }) {
  return <>{error && <p role="alert" className="alert alert-error">{error}</p>}{success && <p role="status" className="alert alert-success">{success}</p>}</>
}
