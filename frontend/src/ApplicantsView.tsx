import { FormEvent, useEffect, useMemo, useRef, useState } from 'react'
import { Applicant, createApplicant, getApplicants, getInterviewers, Interviewer, scheduleApplicantInterview, updateApplicantStatus } from './api'
import Pagination, { paginate } from './Pagination'

const applicantStates: Applicant['status'][] = ['Recibido', 'En revisión', 'Entrevista', 'Seleccionado', 'Contratado', 'Rechazado']

function currentLocalDateTime() {
  return new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

function formatDate(value: string) {
  return new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString('es-CL', { day: '2-digit', month: 'short', year: 'numeric' })
}

function formatDateTime(value: string) {
  return new Date(value).toLocaleString('es-CL', { dateStyle: 'medium', timeStyle: 'short' })
}

export default function ApplicantsView({ token }: { token: string }) {
  const [applicants, setApplicants] = useState<Applicant[]>([])
  const [interviewers, setInterviewers] = useState<Interviewer[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [query, setQuery] = useState('')
  const [stateFilter, setStateFilter] = useState('Todos')
  const [positionFilter, setPositionFilter] = useState('Todos')
  const [dateFilter, setDateFilter] = useState('Todos')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [interviewing, setInterviewing] = useState<Applicant | null>(null)
  const [scheduleError, setScheduleError] = useState('')
  const [page, setPage] = useState(1)
  const [saving, setSaving] = useState(false)
  const createDialog = useRef<HTMLDialogElement>(null)
  const scheduleDialog = useRef<HTMLDialogElement>(null)
  const [createError, setCreateError] = useState('')

  async function loadApplicants() {
    setLoading(true)
    setError('')
    try {
      const [applicantData, interviewerData] = await Promise.all([getApplicants(token), getInterviewers(token)])
      setApplicants(applicantData)
      setInterviewers(interviewerData)
    } catch (loadError) {
      setError(loadError instanceof Error
        ? `Error: no se pueden cargar los postulantes. ${loadError.message}`
        : 'Error: no se pueden cargar los postulantes por ahora. Revisa la conexión y el esquema de postulantes.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { void loadApplicants() }, [token])

  const positions = useMemo(() => [...new Set(applicants.map(item => item.position))].sort((a, b) => a.localeCompare(b, 'es')), [applicants])
  function dateRange() {
    const today = new Date(); today.setHours(0, 0, 0, 0)
    const iso = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
    if (dateFilter === 'custom') return { from: dateFrom, to: dateTo }
    if (dateFilter === 'today') return { from: iso(today), to: iso(today) }
    if (dateFilter === 'week') { const from = new Date(today); from.setDate(from.getDate() - 6); return { from: iso(from), to: iso(today) } }
    if (dateFilter === 'month') { const from = new Date(today); from.setDate(from.getDate() - 29); return { from: iso(from), to: iso(today) } }
    if (dateFilter === 'thisMonth') return { from: iso(new Date(today.getFullYear(), today.getMonth(), 1)), to: iso(today) }
    if (dateFilter === 'previousMonth') return { from: iso(new Date(today.getFullYear(), today.getMonth() - 1, 1)), to: iso(new Date(today.getFullYear(), today.getMonth(), 0)) }
    return { from: '', to: '' }
  }
  const range = dateRange()
  const filtered = applicants.filter(applicant => {
    const text = `${applicant.name} ${applicant.surname} ${applicant.email}`.toLocaleLowerCase('es')
    return (!query || text.includes(query.toLocaleLowerCase('es')))
      && (stateFilter === 'Todos' || applicant.status === stateFilter)
      && (positionFilter === 'Todos' || applicant.position === positionFilter)
      && (!range.from || applicant.appliedAt.slice(0, 10) >= range.from)
      && (!range.to || applicant.appliedAt.slice(0, 10) <= range.to)
  })
  const { pageItems: pageApplicants } = paginate(filtered, page)

  function openSchedule(applicant: Applicant) {
    setInterviewing(applicant)
    setScheduleError('')
    scheduleDialog.current?.showModal()
  }

  async function schedule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!interviewing) return
    const form = event.currentTarget
    const values = Object.fromEntries(new FormData(form))
    values.scheduledAt = new Date(String(values.scheduledAt)).toISOString()
    setSaving(true)
    setScheduleError('')
    setNotice('')
    try {
      await scheduleApplicantInterview(token, interviewing.id, values)
      await loadApplicants()
      scheduleDialog.current?.close()
      setNotice('Entrevista agendada correctamente.')
    } catch (e) {
      setScheduleError(e instanceof Error ? e.message : 'No se pudo agendar la entrevista.')
    } finally {
      setSaving(false)
    }
  }

  async function saveApplicant(event:FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form=event.currentTarget; setSaving(true); setCreateError('')
    try { await createApplicant(token,Object.fromEntries(new FormData(form))); await loadApplicants(); form.reset(); createDialog.current?.close(); setNotice('Postulante registrado.') }
    catch(e) { setCreateError(e instanceof Error ? e.message : 'No se pudo guardar el postulante') }
    finally { setSaving(false) }
  }

  function openCreate() {
    setCreateError('')
    createDialog.current?.showModal()
  }

  async function changeStatus(id:number,status:Applicant['status']) {
    setSaving(true);setError('')
    try { await updateApplicantStatus(token,id,status); await loadApplicants(); setNotice('Estado del postulante actualizado.') }
    catch(e) { setError(e instanceof Error ? e.message : 'No se pudo actualizar el estado') }
    finally { setSaving(false) }
  }

  return <section className="applicants-page">
    <div className="applicants-summary"><div><b>{applicants.length}</b><span>postulantes</span></div><div><b>{applicants.filter(item => item.status === 'Entrevista').length}</b><span>en entrevista</span></div><div><b>{applicants.filter(item => item.status === 'Recibido' || item.status === 'En revisión').length}</b><span>por revisar</span></div></div>
    <div className="data-card applicants-card">
      <div className="data-card-heading"><div><h2>Postulantes</h2><p>Revisa perfiles y coordina las entrevistas del proceso.</p></div><div><button className="primary-button" onClick={openCreate}>＋ Registrar postulante</button> <button className="secondary-button" onClick={() => void loadApplicants()} disabled={loading}>↻ Actualizar</button></div></div>
      <dialog ref={createDialog} className="vacation-dialog" aria-labelledby="applicant-create-title">
        <form className="people-form" onSubmit={event => void saveApplicant(event)}>
          <h2 id="applicant-create-title">Nuevo postulante</h2>
          <label>Nombre<input name="name" required maxLength={100} /></label>
          <label>Apellido<input name="surname" required maxLength={100} /></label>
          <label>Correo<input name="email" type="email" required maxLength={150} /></label>
          <label>Teléfono<input name="phone" maxLength={30} /></label>
          <label>Cargo al que postula<input name="position" required maxLength={120} /></label>
          <label>Observaciones<input name="notes" maxLength={1000} /></label>
          {createError && <p role="alert" className="alert alert-error">{createError}</p>}
          <button className="primary-button" disabled={saving}>{saving ? 'Guardando…' : 'Guardar postulante'}</button>
          <button className="reject-button" type="button" disabled={saving} onClick={() => createDialog.current?.close()}>Cancelar</button>
        </form>
      </dialog>
      <dialog ref={scheduleDialog} className="vacation-dialog" aria-labelledby="interview-create-title" onClose={() => setInterviewing(null)}>
        {interviewing && <form key={interviewing.id} className="people-form" onSubmit={event => void schedule(event)}>
          <h2 id="interview-create-title">Agendar entrevista</h2>
          <p>Con {interviewing.name} {interviewing.surname} · {interviewing.position}</p>
          <div className="form-fields-grid">
            <label>Fecha y hora<input name="scheduledAt" type="datetime-local" min={currentLocalDateTime()} required /></label>
            <label>Etapa<select name="type" defaultValue="Inicial"><option>Inicial</option><option>Técnica</option><option>Final</option></select></label>
            <label>Entrevistador<select name="interviewerId" required defaultValue=""><option value="" disabled>Selecciona un empleado</option>{interviewers.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label>
            <label>Modalidad<select name="modality" defaultValue="Remota"><option>Remota</option><option>Presencial</option></select></label>
            <label className="form-field-wide">Notas<input name="notes" maxLength={1000} placeholder="Opcional" /></label>
          </div>
          {scheduleError && <p role="alert" className="alert alert-error">{scheduleError}</p>}
          <button className="primary-button" disabled={saving}>{saving ? 'Guardando…' : 'Guardar entrevista'}</button>
          <button className="reject-button" type="button" disabled={saving} onClick={() => scheduleDialog.current?.close()}>Cancelar</button>
        </form>}
      </dialog>
      <div className="applicant-filters">
        <label>Buscar<input type="search" value={query} onChange={event => { setQuery(event.target.value); setPage(1) }} placeholder="Nombre o correo" /></label>
        <label>Estado<select value={stateFilter} onChange={event => { setStateFilter(event.target.value); setPage(1) }}><option>Todos</option>{applicantStates.map(state => <option key={state}>{state}</option>)}</select></label>
        <label>Cargo<select value={positionFilter} onChange={event => { setPositionFilter(event.target.value); setPage(1) }}><option>Todos</option>{positions.map(position => <option key={position}>{position}</option>)}</select></label>
        <label>Fecha de postulación<select value={dateFilter} onChange={event => { setDateFilter(event.target.value); setPage(1) }}><option value="Todos">Cualquier fecha</option><option value="today">Hoy</option><option value="week">Últimos 7 días</option><option value="month">Últimos 30 días</option><option value="thisMonth">Este mes</option><option value="previousMonth">Mes anterior</option><option value="custom">Rango personalizado</option></select></label>
        {dateFilter === 'custom' && <><label>Desde<input type="date" value={dateFrom} max={dateTo || undefined} onChange={event => { setDateFrom(event.target.value); setPage(1) }} /></label><label>Hasta<input type="date" value={dateTo} min={dateFrom || undefined} onChange={event => { setDateTo(event.target.value); setPage(1) }} /></label></>}
        <span className="applicant-result-count">{filtered.length} resultados</span>
      </div>
      {error && <div role="alert" className="alert alert-error applicants-alert">{error}<button onClick={() => setError('')}>×</button></div>}
      {notice && <div role="status" className="alert alert-success applicants-alert">{notice}<button onClick={() => setNotice('')}>×</button></div>}
      {!loading && interviewers.length === 0 && <div role="status" className="alert applicants-alert">No hay empleados activos disponibles para asignar como entrevistadores.</div>}
      {loading ? <div className="applicants-loading"><span className="spinner" /> Cargando postulantes…</div>
        : filtered.length === 0 ? <div className="empty-state"><span className="empty-icon">⌕</span><h3>{applicants.length ? 'No hay coincidencias' : 'Aún no hay postulantes'}</h3><p>{applicants.length ? 'Prueba con otros filtros.' : 'Cuando se registren postulaciones, aparecerán en esta lista.'}</p></div>
          : <div className="table-scroll"><table className="applicants-table"><thead><tr><th>POSTULANTE</th><th>CARGO</th><th>FECHA DE POSTULACIÓN</th><th>ESTADO</th><th>ENTREVISTA PRÓXIMA</th><th>ACCIÓN</th></tr></thead><tbody>{pageApplicants.map(applicant => {
            const nextInterview = applicant.interviews.find(interview => interview.status === 'Programada' && Date.parse(interview.scheduledAt) >= Date.now())
            const closed = applicant.status === 'Seleccionado' || applicant.status === 'Contratado' || applicant.status === 'Rechazado'
            return <tr key={applicant.id}>
                <td><div className="applicant-person"><div className="avatar avatar-lilac">{`${applicant.name[0] ?? ''}${applicant.surname[0] ?? ''}`.toUpperCase()}</div><div><b>{applicant.name} {applicant.surname}</b><small>{applicant.email}{applicant.phone ? ` · ${applicant.phone}` : ''}</small></div></div></td>
                <td>{applicant.position}</td><td>{formatDate(applicant.appliedAt)}</td>
                <td><select aria-label={`Estado de ${applicant.name}`} value={applicant.status} disabled={saving || applicant.status === 'Contratado'} onChange={event=>void changeStatus(applicant.id,event.target.value as Applicant['status'])}>{applicantStates.map(status=><option key={status}>{status}</option>)}</select></td>
                <td>{nextInterview ? <><b>{formatDateTime(nextInterview.scheduledAt)}</b><small className="table-secondary">{nextInterview.type} · {nextInterview.interviewer}</small></> : <span className="muted">Sin entrevista</span>}</td>
                <td><button className="approve-button" disabled={closed || interviewers.length === 0} onClick={() => openSchedule(applicant)}>＋ Agendar</button></td>
              </tr>
          })}</tbody></table></div>}
      {!loading && filtered.length > 0 && <Pagination total={filtered.length} page={page} onChange={setPage} />}
    </div>
  </section>
}
