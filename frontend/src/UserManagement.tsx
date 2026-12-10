import { useEffect, useState } from 'react'
import { getManagedUsers, ManagedUser, updateManagedUser } from './api'
import Pagination, { paginate } from './Pagination'

type Props = {
  token: string
  roles: string[]
  currentEmployeeId: number
  onSaved: () => Promise<void>
}

const statusLabels: Record<ManagedUser['status'], string> = {
  activo: 'Activo',
  inactivo: 'Inactivo',
  bloqueado: 'Bloqueado',
}

const roleModules:Record<string,{name:string;roles:string[]}>={
 compras:{name:'Compras',roles:['JEFE_COMPRAS','ANALISTA_COMPRAS','ASISTENTE_COMPRAS']},
 inventario:{name:'Inventario',roles:['JEFE_BODEGA','OPERADOR_BODEGA','CONSULTA_BODEGA']},
 ventas:{name:'e-Commerce y Ventas',roles:['JEFE_VENTAS','ANALISTA_VENTAS','ASISTENTE_VENTAS']},
 crm:{name:'CRM',roles:['CRM_ADMIN','CRM_EJECUTIVO','CRM_ANALISTA']},
 rrhh:{name:'Recursos Humanos',roles:['Jefe RRHH','Jefe(a) RRHH','Jefe(a) de RRHH','Analista RRHH','Analista de RRHH','Asistente RRHH','Coordinador','Analista','Asistente','Supervisor']},
 logistica:{name:'Logística',roles:['LOG_COORDINADOR','LOG_DESPACHO','LOG_RECEPCION']},
 finanzas:{name:'Finanzas',roles:['JEFE_FINANZAS','ANALISTA_FINANZAS','ASISTENTE_FINANZAS','Contador']},
 postventa:{name:'Postventa',roles:['JEFE_POSTVENTA','ANALISTA_POSTVENTA','ASISTENTE_POSTVENTA']},
}

export default function UserManagement({ token, roles, currentEmployeeId, onSaved }: Props) {
  const [users, setUsers] = useState<ManagedUser[]>([])
  const [selectedRoles, setSelectedRoles] = useState<Record<number, string[]>>({})
  const [moduleFilter,setModuleFilter]=useState('Todos')
  const [onlyAssigned,setOnlyAssigned]=useState(false)
  const [page,setPage]=useState(1)
  const [selectedStatuses, setSelectedStatuses] = useState<Record<number, ManagedUser['status']>>({})
  const [selectedEmployeeStatuses, setSelectedEmployeeStatuses] = useState<Record<number, ManagedUser['employeeStatus']>>({})
  const [passwords, setPasswords] = useState<Record<number, string>>({})
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState<number | null>(null)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  useEffect(() => {
    let active = true
    getManagedUsers(token)
      .then(rows => {
        if (!active) return
        setUsers(rows)
        setSelectedRoles(Object.fromEntries(rows.map(user => [user.id, user.roles ?? (user.role==='Sin rol'?[]:[user.role])])))
        setSelectedStatuses(Object.fromEntries(rows.map(user => [user.id, user.status])))
        setSelectedEmployeeStatuses(Object.fromEntries(rows.map(user => [user.id, user.employeeStatus])))
      })
      .catch(loadError => {
        if (active) setError(loadError instanceof Error ? loadError.message : 'No se pudieron cargar los usuarios')
      })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [token])

  const save = async (user: ManagedUser) => {
    setBusyId(user.id)
    setError('')
    setSuccess('')
    try {
      const userRoles=selectedRoles[user.id] ?? user.roles ?? (user.role==='Sin rol'?[]:[user.role])
      const employeeStatus=selectedEmployeeStatuses[user.id] ?? user.employeeStatus
      const accountStatus=selectedStatuses[user.id] ?? user.status
      await updateManagedUser(token, user.id, {
        roles:userRoles,
        ...(accountStatus !== user.status ? { status: accountStatus } : {}),
        ...(employeeStatus !== user.employeeStatus ? { employeeStatus } : {}),
        ...(passwords[user.id] ? { password: passwords[user.id] } : {}),
      })
      const savedAccountStatus = employeeStatus === 'inactivo' ? 'inactivo' : accountStatus
      setPasswords(current => ({ ...current, [user.id]: '' }))
      setSelectedStatuses(current => ({ ...current, [user.id]: savedAccountStatus }))
      setUsers(current => current.map(item => ({
        ...item,
        ...(item.id === user.id ? {
          roles:userRoles,
          role:userRoles[0]??'Sin rol',
          status: savedAccountStatus,
          employeeStatus,
        } : {}),
      })))
      setSuccess(`Cambios guardados para ${user.name}.`)
      await onSaved()
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'No se pudieron guardar los cambios')
    } finally {
      setBusyId(null)
    }
  }

  const selectedModule=roleModules[moduleFilter]
  const visibleRoles=selectedModule?roles.filter(role=>selectedModule.roles.includes(role)):[]
  const shownUsers=selectedModule&&onlyAssigned?users.filter(user=>(selectedRoles[user.id]??user.roles??[]).some(role=>selectedModule.roles.includes(role))):users
  const savedRoles=(user:ManagedUser)=>user.roles??(user.role==='Sin rol'?[]:[user.role])
  // Hay cambios sin guardar si cambian los roles, el estado o se escribió una contraseña.
  const isDirty=(user:ManagedUser)=>{
    const before=[...savedRoles(user)].sort().join('|')
    const after=[...(selectedRoles[user.id]??savedRoles(user))].sort().join('|')
    return before!==after
      ||(selectedStatuses[user.id]??user.status)!==user.status
      ||(selectedEmployeeStatuses[user.id]??user.employeeStatus)!==user.employeeStatus
      ||Boolean(passwords[user.id])
  }
  const { pageItems: pageUsers } = paginate(shownUsers, page)
  return <section className="data-card user-management">
    <div className="data-card-heading"><div><h2>Usuarios registrados</h2><p>Filtra por módulo y asigna un rol de acceso por área.</p></div><span className="soft-chip">{users.length} cuentas</span></div>
    <div className="user-filters">
      <label>Módulo<select value={moduleFilter} onChange={event=>{setModuleFilter(event.target.value);setPage(1)}}><option value="Todos">Todos los módulos</option>{Object.entries(roleModules).map(([id,module])=><option key={id} value={id}>{module.name}</option>)}</select></label>
      {selectedModule&&<label className="user-filter-check"><input type="checkbox" checked={onlyAssigned} onChange={event=>{setOnlyAssigned(event.target.checked);setPage(1)}}/>Solo usuarios con acceso a {selectedModule.name}</label>}
    </div>
    {error && <div className="alert alert-error user-management-alert" role="alert">{error}</div>}
    {success && <div className="alert alert-success user-management-alert" role="status">{success}</div>}
    {loading ? <p className="user-management-empty">Cargando cuentas…</p> : users.length === 0 ? <p className="user-management-empty">No hay usuarios registrados en la base de datos.</p> : shownUsers.length === 0 ? <p className="user-management-empty">Ningún usuario tiene acceso a {selectedModule?.name ?? 'este módulo'}.</p> : <><div className="table-scroll"><table className="users-table">
      <thead><tr><th>USUARIO</th><th>{selectedModule?`ROL · ${selectedModule.name.toUpperCase()}`:'ROLES POR MÓDULO'}</th><th>ESTADO EMPLEADO</th><th>ESTADO CUENTA</th><th>RESTABLECER CONTRASEÑA</th><th /></tr></thead>
      <tbody>{pageUsers.map(user => <tr key={user.id}>
        <td><span className="table-person"><span><b>{user.name}{user.id === currentEmployeeId ? ' · Tú' : ''}</b><small>{user.email || 'Sin correo'} · Último acceso: {user.lastLogin ? new Date(user.lastLogin).toLocaleString('es-CL') : 'Nunca'}</small></span></span></td>
        <td>{selectedModule?<select aria-label={`Rol de ${user.name} en ${selectedModule.name}`} value={(selectedRoles[user.id]??user.roles??[]).find(role=>selectedModule.roles.includes(role))??''} onChange={event=>setSelectedRoles(current=>{const existing=current[user.id]??user.roles??(user.role==='Sin rol'?[]:[user.role]);return {...current,[user.id]:[...existing.filter(role=>!selectedModule.roles.includes(role)),...(event.target.value?[event.target.value]:[])]}})}><option value="">Sin acceso al módulo</option>{visibleRoles.map(role=><option key={role}>{role}</option>)}</select>:<span className="role-chip-list">{(selectedRoles[user.id]??user.roles??(user.role==='Sin rol'?[]:[user.role])).length? (selectedRoles[user.id]??user.roles??[user.role]).map(role=><small key={role}>{role}</small>):'Sin roles asignados'}</span>}</td>
        <td><select aria-label={`Estado empleado de ${user.name}`} value={selectedEmployeeStatuses[user.id] ?? user.employeeStatus} onChange={event => setSelectedEmployeeStatuses(current => ({ ...current, [user.id]: event.target.value as ManagedUser['employeeStatus'] }))}>
          <option value="activo">Activo</option><option value="inactivo">Inactivo</option>
        </select></td>
        <td><select aria-label={`Estado de cuenta de ${user.name}`} value={selectedStatuses[user.id] ?? user.status} onChange={event => setSelectedStatuses(current => ({ ...current, [user.id]: event.target.value as ManagedUser['status'] }))}>
          {(Object.keys(statusLabels) as ManagedUser['status'][]).map(status => <option key={status} value={status}>{statusLabels[status]}</option>)}
        </select></td>
        <td><input aria-label={`Nueva contraseña para ${user.name}`} type="password" autoComplete="new-password" minLength={8} maxLength={72} placeholder="Opcional · mínimo 8" value={passwords[user.id] ?? ''} onChange={event => setPasswords(current => ({ ...current, [user.id]: event.target.value }))} /></td>
        <td><button className="user-save-button" disabled={busyId === user.id || !isDirty(user)} title={isDirty(user) ? undefined : 'Sin cambios por guardar'} onClick={() => void save(user)}>{busyId === user.id ? 'Guardando…' : 'Guardar'}</button></td>
      </tr>)}</tbody>
    </table></div>
    <Pagination total={shownUsers.length} page={page} onChange={setPage} /></>}
  </section>
}
