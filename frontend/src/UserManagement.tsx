import { useEffect, useState } from 'react'
import { getManagedUsers, ManagedUser, updateManagedUser } from './api'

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

export default function UserManagement({ token, roles, currentEmployeeId, onSaved }: Props) {
  const [users, setUsers] = useState<ManagedUser[]>([])
  const [selectedRoles, setSelectedRoles] = useState<Record<number, string>>({})
  const [selectedStatuses, setSelectedStatuses] = useState<Record<number, ManagedUser['status']>>({})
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
        setSelectedRoles(Object.fromEntries(rows.map(user => [user.id, user.role])))
        setSelectedStatuses(Object.fromEntries(rows.map(user => [user.id, user.status])))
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
      await updateManagedUser(token, user.id, {
        role: selectedRoles[user.id] ?? user.role,
        status: selectedStatuses[user.id] ?? user.status,
        ...(passwords[user.id] ? { password: passwords[user.id] } : {}),
      })
      setPasswords(current => ({ ...current, [user.id]: '' }))
      setUsers(current => current.map(item => ({
        ...item,
        ...(item.id === user.id ? { role: selectedRoles[user.id] ?? item.role, status: selectedStatuses[user.id] ?? item.status } : {}),
      })))
      setSuccess(`Cambios guardados para ${user.name}.`)
      await onSaved()
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'No se pudieron guardar los cambios')
    } finally {
      setBusyId(null)
    }
  }

  return <section className="data-card user-management">
    <div className="data-card-heading"><div><h2>Usuarios registrados</h2><p>Modifica roles, estado de acceso y restablece contraseñas.</p></div><span className="soft-chip">{users.length} cuentas</span></div>
    {error && <div className="alert alert-error user-management-alert" role="alert">{error}</div>}
    {success && <div className="alert alert-success user-management-alert" role="status">{success}</div>}
    {loading ? <p className="user-management-empty">Cargando cuentas…</p> : users.length === 0 ? <p className="user-management-empty">No hay usuarios registrados en la base de datos.</p> : <div className="table-scroll"><table className="users-table">
      <thead><tr><th>USUARIO</th><th>ROL</th><th>ESTADO</th><th>RESTABLECER CONTRASEÑA</th><th /></tr></thead>
      <tbody>{users.map(user => <tr key={user.id}>
        <td><span className="table-person"><span><b>{user.name}{user.id === currentEmployeeId ? ' · Tú' : ''}</b><small>{user.email || 'Sin correo'} · Último acceso: {user.lastLogin ? new Date(user.lastLogin).toLocaleString('es-CL') : 'Nunca'}</small></span></span></td>
        <td><select aria-label={`Rol de ${user.name}`} value={selectedRoles[user.id] ?? user.role} onChange={event => setSelectedRoles(current => ({ ...current, [user.id]: event.target.value }))}>
          {user.role === 'Sin rol' && <option value="Sin rol" disabled>Sin rol asignado</option>}
          {roles.map(role => <option key={role} value={role}>{role}</option>)}
        </select></td>
        <td><select aria-label={`Estado de ${user.name}`} value={selectedStatuses[user.id] ?? user.status} onChange={event => setSelectedStatuses(current => ({ ...current, [user.id]: event.target.value as ManagedUser['status'] }))}>
          {(Object.keys(statusLabels) as ManagedUser['status'][]).map(status => <option key={status} value={status}>{statusLabels[status]}</option>)}
        </select></td>
        <td><input aria-label={`Nueva contraseña para ${user.name}`} type="password" autoComplete="new-password" minLength={8} maxLength={72} placeholder="Opcional · mínimo 8" value={passwords[user.id] ?? ''} onChange={event => setPasswords(current => ({ ...current, [user.id]: event.target.value }))} /></td>
        <td><button className="primary-button user-save-button" disabled={busyId === user.id} onClick={() => void save(user)}>{busyId === user.id ? 'Guardando…' : 'Guardar'}</button></td>
      </tr>)}</tbody>
    </table></div>}
  </section>
}
