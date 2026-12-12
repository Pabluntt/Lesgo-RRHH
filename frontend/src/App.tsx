import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { UserForm, EmployeeForm, ContractForm, ProfileForm, VacationForm, LeaveForm } from './PeopleForms'
import UserManagement from './UserManagement'
import ApplicantsView from './ApplicantsView'
import KpisView from './KpisView'
import Pagination, { paginate } from './Pagination'
import {
  AbsenceRequest,
  AuditLog,
  DashboardData,
  Employee,
  EmploymentContract,
  decideRequest,
  getDashboard,
  login,
  authorizeModuleAccess,
  renewContract,
  terminateContract,
  createTermination,
  getTerminations,
  TerminationProcess,
  getPayrolls, getMyPayrolls, createPayroll, calculateNextPayrolls, decidePayroll, PayrollRequest,
} from './api'

type Section = 'Indicadores' | 'Plantilla' | 'Postulantes' | 'Licencias' | 'Vacaciones' | 'Mis vacaciones' | 'Mis licencias' | 'Mis liquidaciones' | 'Mi Cuenta' | 'Contratos' | 'Desvinculaciones' | 'Liquidaciones' | 'Usuarios y roles' | 'Crear empleado' | 'Crear contrato'

const modules = [
  { id: 'compras', name: 'Compras', description: 'Gestiona órdenes y proveedores.', icon: '▤', color: 'coral' },
  { id: 'inventario', name: 'Inventario', description: 'Controla productos y existencias.', icon: '▦', color: 'amber' },
  { id: 'ventas', name: 'e-Commerce y Ventas', description: 'Administra ventas y canales digitales.', icon: '↗', color: 'blue' },
  { id: 'crm', name: 'CRM', description: 'Mantén las relaciones con tus clientes.', icon: '◎', color: 'violet' },
  { id: 'rrhh', name: 'Recursos Humanos', description: 'Personas, equipo y gestión laboral.', icon: '♙', color: 'green' },
  { id: 'logistica', name: 'Logística y Transporte', description: 'Coordina entregas y operaciones.', icon: '⌁', color: 'cyan' },
  { id: 'finanzas', name: 'Finanzas', description: 'Consulta y organiza las finanzas.', icon: '$', color: 'indigo' },
  { id: 'postventa', name: 'Postventa', description: 'Acompaña a tus clientes después de la compra.', icon: '♡', color: 'pink' },
]

const moduleUrls: Record<string, string> = {
  compras: import.meta.env.VITE_MODULE_COMPRAS_URL || 'http://localhost:5174',
  inventario: import.meta.env.VITE_MODULE_INVENTARIO_URL || 'http://localhost:5175',
  ventas: import.meta.env.VITE_MODULE_VENTAS_URL || 'http://localhost:5176',
  crm: import.meta.env.VITE_MODULE_CRM_URL || 'http://localhost:5177',
  logistica: import.meta.env.VITE_MODULE_LOGISTICA_URL || 'http://localhost:5173',
  finanzas: import.meta.env.VITE_MODULE_FINANZAS_URL || 'http://localhost:5179',
  postventa: import.meta.env.VITE_MODULE_POSTVENTA_URL || 'http://localhost:5180',
}

const moduleRoles: Record<string, string[]> = {
  compras: ['JEFE_COMPRAS', 'ANALISTA_COMPRAS', 'ASISTENTE_COMPRAS'],
  inventario: ['JEFE_BODEGA', 'OPERADOR_BODEGA', 'CONSULTA_BODEGA'],
  ventas: ['JEFE_VENTAS', 'ANALISTA_VENTAS', 'ASISTENTE_VENTAS'],
  crm: ['CRM_ADMIN', 'CRM_EJECUTIVO', 'CRM_ANALISTA'],
  rrhh: ['Jefe RRHH', 'Jefe(a) RRHH', 'Jefe(a) de RRHH', 'Analista RRHH', 'Analista de RRHH', 'Asistente RRHH', 'Coordinador', 'Analista', 'Asistente', 'Supervisor'],
  logistica: ['LOG_COORDINADOR', 'LOG_DESPACHO', 'LOG_RECEPCION'],
  finanzas: ['JEFE_FINANZAS', 'ANALISTA_FINANZAS', 'ASISTENTE_FINANZAS', 'Contador'],
  postventa: ['JEFE_POSTVENTA', 'ANALISTA_POSTVENTA', 'ASISTENTE_POSTVENTA'],
}

function hasModuleAccess(moduleId: string, role: string, roles:string[] = []) {
  if (moduleId === 'rrhh') return true
  const assigned=roles.length?roles:[role]
  return assigned.includes('Administrador') || (moduleRoles[moduleId] ?? []).some(item=>assigned.includes(item))
}

function getSavedRole() {
  try {
    const savedUser = JSON.parse(localStorage.getItem('lesgo-user') || 'null')
    if (typeof savedUser?.role === 'string' && savedUser.role) return savedUser.role

    const tokenPayload = localStorage.getItem('lesgo-token')?.split('.')[1]
    if (!tokenPayload) return ''
    const base64 = tokenPayload.replace(/-/g, '+').replace(/_/g, '/')
    const payload = JSON.parse(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '=')))
    return typeof payload.role === 'string' ? payload.role : ''
  } catch {
    return ''
  }
}

function getSavedRoles():string[] {
 try { const user=JSON.parse(localStorage.getItem('lesgo-user')||'null');return Array.isArray(user?.roles)?user.roles.filter((role:unknown)=>typeof role==='string'):[] } catch { return [] }
}

function getSavedInactive() {
  try { return JSON.parse(localStorage.getItem('lesgo-user') || 'null')?.inactive === true } catch { return false }
}

const navItems: { name: Section; icon: string; group: string }[] = [
  { name: 'Indicadores', icon: '▥', group: 'ANÁLISIS' },
  { name: 'Plantilla', icon: '◉', group: 'PERSONAS' },
  { name: 'Crear empleado', icon: '+', group: 'PERSONAS' },
  { name: 'Postulantes', icon: '◎', group: 'PERSONAS' },
  { name: 'Licencias', icon: '▤', group: 'PERSONAS' },
  { name: 'Vacaciones', icon: '◷', group: 'PERSONAS' },
  { name: 'Contratos', icon: '▣', group: 'GESTIÓN' },
  { name: 'Crear contrato', icon: '+', group: 'GESTIÓN' },
  { name: 'Desvinculaciones', icon: '↗', group: 'GESTIÓN' },
  { name: 'Liquidaciones', icon: '$', group: 'GESTIÓN' },
  { name: 'Mis vacaciones', icon: '☼', group: 'MI ESPACIO' },
  { name: 'Mis licencias', icon: '✚', group: 'MI ESPACIO' },
  { name: 'Mis liquidaciones', icon: '$', group: 'MI ESPACIO' },
  { name: 'Mi Cuenta', icon: '○', group: 'CUENTA' },
  { name: 'Usuarios y roles', icon: '♙', group: 'CUENTA' },
]

function formatDate(value: string) {
  return new Date(`${value}T00:00:00`).toLocaleDateString('es-ES', { day: '2-digit', month: 'short', year: 'numeric' })
}

function initials(name: string) {
  return name.split(' ').slice(0, 2).map((part) => part[0]).join('').toUpperCase()
}

function App() {
  const [token, setToken] = useState(() => localStorage.getItem('lesgo-token'))
  const [selectedModule, setSelectedModule] = useState<string | null>(null)
  const [section, setSection] = useState<Section>('Plantilla')
  const [menuOpen, setMenuOpen] = useState(false)
  const menuButton = useRef<HTMLButtonElement>(null)
  const [dashboard, setDashboard] = useState<DashboardData | null>(null)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [moduleAccessError, setModuleAccessError] = useState('')

  const refresh = useCallback(async (activeToken: string) => {
    const data = await getDashboard(activeToken)
    setDashboard(data)
  }, [])

  useEffect(() => {
    if (!token || selectedModule !== 'rrhh') {
      setLoading(false)
      return
    }
    refresh(token)
      .catch(() => {
        localStorage.removeItem('lesgo-token')
        setToken(null)
      })
      .finally(() => setLoading(false))
  }, [token, selectedModule, refresh])

  // Al abrir otro módulo el navegador puede conservar esta página en BFCache.
  // Al volver con Atrás, restaura también el estado `loading`; pageshow lo limpia.
  useEffect(() => {
    const restoreModulePicker = () => {
      if (selectedModule !== 'rrhh') setLoading(false)
    }
    window.addEventListener('pageshow', restoreModulePicker)
    return () => window.removeEventListener('pageshow', restoreModulePicker)
  }, [selectedModule])

  useEffect(() => {
    const restoreModuleFromHistory = (event: PopStateEvent) => {
      const module = event.state?.selectedModule === 'rrhh' ? 'rrhh' : null
      setSelectedModule(module)
      setModuleAccessError('')
      if (module === 'rrhh') {
        setLoading(true)
      } else {
        setDashboard(null)
        setSection('Plantilla')
        setLoading(false)
      }
    }
    window.addEventListener('popstate', restoreModuleFromHistory)
    return () => window.removeEventListener('popstate', restoreModuleFromHistory)
  }, [])

  const runAction = async (action: () => Promise<unknown>, success: string) => {
    if (!token) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await action()
      await refresh(token)
      setNotice(success)
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : 'Ocurrió un error')
    } finally {
      setBusy(false)
    }
  }

  const handleLogout = () => {
    localStorage.removeItem('lesgo-token')
    localStorage.removeItem('lesgo-user')
    setToken(null)
    setSelectedModule(null)
    setDashboard(null)
    setSection('Plantilla')
  }

  if (loading) return <div className="loading-screen"><span className="spinner" />Cargando espacio de trabajo…</div>
  if (!token || !dashboard) {
    if (!token) return <LoginScreen onLogin={(newToken, userName, role, roles, inactive) => { localStorage.setItem('lesgo-token', newToken); if (userName) localStorage.setItem('lesgo-user', JSON.stringify({ name: userName, role, roles, inactive })); setSelectedModule(null); setToken(newToken) }} />
    if (selectedModule !== 'rrhh') return <ModulePicker accessError={moduleAccessError} onSelect={async (id) => {
      setModuleAccessError('')
      setLoading(true)
      try {
        await authorizeModuleAccess(token, id)
        if (id === 'rrhh') {
          window.history.pushState({ selectedModule: 'rrhh' }, '', window.location.href)
          setSelectedModule(id)
          return
        }
        const destination = moduleUrls[id]
        if (!destination) throw new Error('No hay una URL configurada para este módulo')
        setLoading(false)
        window.location.assign(`${destination}#token=${encodeURIComponent(token)}`)
      } catch (accessError) {
        setModuleAccessError(accessError instanceof Error ? accessError.message : 'No se pudo validar el acceso al módulo')
        setLoading(false)
      }
    }} onLogout={handleLogout} />
    if (loading) return <div className="loading-screen"><span className="spinner" />Cargando espacio de trabajo…</div>
    return <div className="loading-screen"><span>No se pudo cargar Recursos Humanos. <button className="text-button" onClick={() => { setDashboard(null); setSelectedModule(null) }}>Volver a módulos</button></span></div>
  }

  const employee = dashboard.account.employee
  const accountRoles = dashboard.account.roles?.length ? dashboard.account.roles : [dashboard.account.role]
  const inactiveLimited = Boolean(dashboard.account.inactive && !accountRoles.includes('Administrador'))
  // Debe coincidir con managerRoles / staffRoles del backend (backend/src/hr/validation.ts).
  const manager = !inactiveLimited && accountRoles.some(role => managerRoles.includes(role))
  const staff = !inactiveLimited && accountRoles.some(role => staffRoles.includes(role))
  const personalSections: Section[] = ['Mis vacaciones', 'Mis licencias', 'Mis liquidaciones', 'Mi Cuenta']
  const currentSection: Section = inactiveLimited && !personalSections.includes(section) ? 'Mis vacaciones' : section
  if (employee && !employee.profileComplete) return <ProfileForm token={token} employee={employee} onSaved={() => refresh(token)} onLogout={handleLogout} />
  // Mismo criterio que RequestsView: "Licencias" = todo tipo salvo Vacaciones.
  const pending = dashboard.requests.filter((request) => request.status === 'Pendiente')
  const pendingCounts: Partial<Record<Section, number>> = {
    Licencias: pending.filter((request) => request.type !== 'Vacaciones').length,
    Vacaciones: pending.filter((request) => request.type === 'Vacaciones').length,
  }
  const visibleNav = inactiveLimited
    ? navItems.filter(item => personalSections.includes(item.name))
    : navItems.filter(item => (manager || !managerSections.includes(item.name)) && (staff || !staffSections.includes(item.name)))
  const self = dashboard.employees.find((item) => item.id === dashboard.account.employeeId)

  const selectSection = (nextSection: Section) => {
    setSection(nextSection)
    setNotice('')
    setError('')
    if (menuOpen) {
      setMenuOpen(false)
      menuButton.current?.focus()
    }
    window.scrollTo({ top: 0 })
  }

  return (
    <div className="app-shell">
      <aside className={`sidebar${menuOpen ? ' sidebar-open' : ''}`} onKeyDown={event => {
        if (event.key === 'Escape' && menuOpen) {
          setMenuOpen(false)
          menuButton.current?.focus()
        }
      }}>
        <div className="sidebar-header">
          <div className="brand" title="LesGo ERP"><span className="lesgo-logo-text">LesGo</span><span className="lesgo-logo-badge">ERP</span></div>
          <button ref={menuButton} className="sidebar-toggle" type="button" aria-expanded={menuOpen} aria-controls="rrhh-sidebar-menu" onClick={() => setMenuOpen(open => !open)}>
            {menuOpen ? 'Cerrar menú' : 'Menú de RRHH'}
          </button>
        </div>
        <div className="workspace-switch"><span className="workspace-avatar">L</span><span><b>Lesgo Company</b><small>Workspace de empresa</small></span><span className="chevron">⌄</span></div>
        <div className="sidebar-menu" id="rrhh-sidebar-menu">
        <nav className="nav-list" aria-label="Secciones de RRHH">
          {visibleNav.map((item, index) => (
            <div key={item.name}>
              {(index === 0 || visibleNav[index - 1].group !== item.group) && <p className="nav-label">{item.group}</p>}
              <button className={`nav-item ${currentSection === item.name ? 'active' : ''}`} aria-current={currentSection === item.name ? 'page' : undefined} onClick={() => selectSection(item.name)}>
                <span className="nav-icon">{item.icon}</span>{item.name}
                {staff && (pendingCounts[item.name] ?? 0) > 0 && <span className="nav-count">{pendingCounts[item.name]}</span>}
              </button>
            </div>
          ))}
        </nav>
        <div className="sidebar-bottom"><div className="help-card"><span className="help-icon">?</span><div><b>¿Necesitas ayuda?</b><small>Contacta con soporte</small></div><span>↗</span></div><div className="profile-mini"><div className="avatar avatar-indigo">{initials(employee?.name ?? 'AR')}</div><div className="profile-copy"><b>{employee?.name ?? 'Admin'}</b><small>{dashboard.account.role}</small></div><button className="logout-icon" title="Cerrar sesión" onClick={handleLogout}>↪</button></div></div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar"><div className="breadcrumbs"><span>Recursos Humanos</span><span className="crumb-divider">/</span><b>{currentSection}</b></div><div className="topbar-actions"><span className="today-label">{new Date().toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' })}</span><button className="icon-button notification-button" aria-label="Notificaciones">♧<i /></button><div className="avatar avatar-indigo small-avatar">{initials(employee?.name ?? 'AR')}</div></div></header>
        <div className="content-wrap">
          <div className="page-heading"><div><p className="eyebrow">ESPACIO DE TRABAJO</p><h1>{currentSection}</h1><p className="subtitle">{sectionDescription(currentSection)}</p></div><div className="heading-actions"><span className="live-indicator"><i /> Datos de RRHH</span></div></div>
          {inactiveLimited && <div className="alert">Tu usuario está inactivo. Puedes consultar tus solicitudes y gestionar tus asuntos personales; las funciones administrativas están deshabilitadas.</div>}
          {error && <div className="alert alert-error">{error}<button onClick={() => setError('')}>×</button></div>}
          {notice && <div className="alert alert-success">{notice}<button onClick={() => setNotice('')}>×</button></div>}
          {currentSection === 'Indicadores' && manager && <KpisView token={token} />}
          {currentSection === 'Plantilla' && <PeopleView employees={dashboard.employees} requests={dashboard.requests} contracts={dashboard.contracts} />}
          {currentSection === 'Usuarios y roles' && manager && <UserAdminView token={token} roles={dashboard.roles} employees={dashboard.employees} currentEmployeeId={dashboard.account.employeeId} onSaved={() => refresh(token)} />}
          {currentSection === 'Crear empleado' && staff && <EmployeeForm token={token} onSaved={() => refresh(token)} />}
          {currentSection === 'Crear contrato' && manager && <ContractForm token={token} employees={dashboard.employees} onSaved={() => refresh(token)} />}
          {currentSection === 'Postulantes' && staff && <ApplicantsView token={token} />}
          {currentSection === 'Licencias' && staff && <RequestsView kind="Licencia médica" requests={dashboard.requests} employees={dashboard.employees} busy={busy} ownEmployeeId={manager ? undefined : dashboard.account.employeeId} onDecision={(id, decision) => runAction(() => decideRequest(token, id, decision), `Solicitud ${decision.toLowerCase()}.`)} />}
          {currentSection === 'Vacaciones' && staff && <RequestsView kind="Vacaciones" requests={dashboard.requests} employees={dashboard.employees} busy={busy} ownEmployeeId={manager ? undefined : dashboard.account.employeeId} onDecision={(id, decision) => runAction(() => decideRequest(token, id, decision), `Solicitud ${decision.toLowerCase()}.`)} />}
          {currentSection === 'Mis vacaciones' && <MyVacationsView token={token} employee={self} requests={dashboard.requests} onSaved={() => refresh(token)} />}
          {currentSection === 'Mis licencias' && <MyLeavesView token={token} employee={self} requests={dashboard.requests} onSaved={() => refresh(token)} />}
          {currentSection === 'Mis liquidaciones' && <PayrollView token={token} />}
          {currentSection === 'Contratos' && <ContractsView contracts={dashboard.contracts} employees={dashboard.employees} busy={busy} canManage={manager} onRenew={(id) => runAction(() => renewContract(token, id), 'Contrato renovado por un año.')} onTerminate={(id) => runAction(() => terminateContract(token, id), 'Contrato terminado anticipadamente.')} />}
          {currentSection === 'Mi Cuenta' && <AccountView account={dashboard.account} logs={dashboard.logs} />}
          {currentSection === 'Desvinculaciones' && manager && <TerminationView token={token} employees={dashboard.employees} contracts={dashboard.contracts} />}
          {currentSection === 'Liquidaciones' && manager && <PayrollView token={token} management={dashboard} />}
          <footer className="page-footer"><span>Lesgo People <span className="footer-dot">·</span> Gestión de talento</span><span>Panel de Recursos Humanos</span></footer>
        </div>
      </main>
    </div>
  )
}

function ModulePicker({ onSelect, onLogout, accessError }: { onSelect: (id: string) => void | Promise<void>; onLogout: () => void; accessError: string }) {
  const savedUser = (() => {
    try { return JSON.parse(localStorage.getItem('lesgo-user') || 'null') as { name?: string } | null } catch { return null }
  })()
  const username = savedUser?.name
  const role = getSavedRole()
  const roles=getSavedRoles()
  const inactive = getSavedInactive()
  return <main className="module-picker">
    <header className="module-topbar"><div className="login-brand" title="LesGo ERP"><span className="lesgo-logo-text">LesGo</span><span className="lesgo-logo-badge">ERP</span></div><button className="module-logout" onClick={onLogout}>Cerrar sesión <span>↪</span></button></header>
    <section className="module-content">{accessError && <div className="alert alert-error" role="alert">{accessError}</div>}<div className="module-intro"><p className="eyebrow">PLATAFORMA LESGO</p><h1>Hola{username ? `, ${username}` : ''}.<br /><span>¿A dónde vamos hoy?</span></h1><p>Rol: <b>{role || 'Sin rol asignado'}</b>. Selecciona un módulo habilitado para continuar.</p></div>
      <div className="module-grid">{modules.map((item, index) => {
        const allowed = item.id === 'rrhh' || (!inactive && hasModuleAccess(item.id, role, roles))
        return <button key={item.id} className={`module-card ${allowed ? '' : 'module-card-disabled'}`} onClick={() => onSelect(item.id)} disabled={!allowed} aria-disabled={!allowed} style={{ animationDelay: `${index * 45}ms` }}><span className={`module-icon ${item.color}`}>{item.icon}</span><span className="module-card-copy"><b>{item.name}</b><small>{allowed ? item.description : 'No habilitado para tu rol.'}</small></span><span className="module-arrow">{allowed ? '↗' : '🔒'}</span></button>
      })}</div>
      <footer className="module-footer"><span>LESGO <i>·</i> PEOPLE FIRST</span><span>Un espacio para cada parte de tu negocio</span></footer>
    </section>
  </main>
}

// Secciones solo para jefaturas (managerRoles) y para personal de RRHH (staffRoles, incluye Analista RRHH).
const managerRoles = ['Administrador', 'Jefe RRHH']
const staffRoles = [...managerRoles, 'Analista RRHH', 'Analista de RRHH']
const managerSections: Section[] = ['Indicadores', 'Usuarios y roles', 'Crear contrato', 'Desvinculaciones', 'Liquidaciones']
const staffSections: Section[] = ['Crear empleado', 'Postulantes', 'Licencias', 'Vacaciones']

function sectionDescription(section: Section) {
  const descriptions: Record<Section, string> = {
    Indicadores: 'KPIs estratégicos y tácticos calculados con los datos del módulo.',
    Plantilla: 'Conoce a las personas que hacen crecer al equipo.',
    Postulantes: 'Filtra candidatos y agenda entrevistas para el equipo.',
    Licencias: 'Gestiona las licencias médicas y permisos del equipo.',
    Vacaciones: 'Revisa y administra las solicitudes de vacaciones.',
    'Mis vacaciones': 'Consulta tu saldo y solicita tus días de vacaciones.',
    'Mis licencias': 'Solicita licencias médicas y permisos, y revisa su estado.',
    'Mis liquidaciones': 'Consulta tus liquidaciones y revisa su estado de pago.',
    'Mi Cuenta': 'Consulta la información de tu cuenta y perfil.',
    Contratos: 'Administra vigencias, renovaciones y alertas contractuales.',
    Desvinculaciones: 'Registro de procesos de salida y finiquitos.',
    Liquidaciones: 'Prepara solicitudes de pago y revisa su aprobación antes de enviarlas a Finanzas.',
    'Usuarios y roles': 'Crea cuentas y administra sus roles, estado y contraseñas.',
    'Crear empleado': 'Registra los datos personales y laborales de una persona.',
    'Crear contrato': 'Asocia las condiciones de contratación a un empleado.',
  }
  return descriptions[section]
}

function LoginScreen({ onLogin }: { onLogin: (token: string, userName?: string, role?: string, roles?:string[], inactive?: boolean) => void }) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setSubmitting(true)
    setError('')
    try {
      const result = await login(username, password)
      onLogin(result.accessToken, result.user?.username, result.user?.role, result.user?.roles, result.user?.inactive)
    } catch (loginError) {
      setError(loginError instanceof Error ? loginError.message : 'No se pudo iniciar sesión')
    } finally {
      setSubmitting(false)
    }
  }

  return <main className="login-layout"><div className="login-art"><div className="login-brand" title="LesGo ERP"><span className="lesgo-logo-text">LesGo</span><span className="lesgo-logo-badge">ERP</span></div><div className="art-copy"><span className="art-tag">PERSONAS QUE HACEN</span><h1>El trabajo,<br />más humano.</h1><p>Todo lo que necesitas para cuidar y hacer crecer a tu equipo, en un solo lugar.</p></div><div className="art-orbit orbit-one" /><div className="art-orbit orbit-two" /><div className="art-bottom">LESGO · PEOPLE FIRST</div></div><div className="login-panel"><form className="login-form" onSubmit={submit}><div className="login-symbol">✳</div><p className="eyebrow">BIENVENIDO DE NUEVO</p><h2>Inicia sesión</h2><p className="login-subtitle">Ingresa tus credenciales para acceder al espacio de RRHH.</p>{error && <div className="alert alert-error">{error}</div>}<label htmlFor="username">Correo o usuario</label><div className="input-wrap"><span>◎</span><input id="username" value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="username" placeholder="nombre@empresa.cl" required /></div><label htmlFor="password">Contraseña</label><div className="input-wrap"><span>⌑</span><input id="password" type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" placeholder="Tu contraseña" required /></div><button className="primary-button login-submit" disabled={submitting}>{submitting ? 'Ingresando…' : 'Iniciar sesión'}<span>→</span></button><p className="demo-hint"><span>ⓘ</span> Entorno de prueba: usuario <b>admin</b> · contraseña <b>admin123</b></p></form><div className="login-footer">© 2026 Lesgo People <span>Privacidad&nbsp;&nbsp; · &nbsp;&nbsp;Ayuda</span></div></div></main>
}

function PeopleView({ employees, requests, contracts }: { employees: Employee[]; requests: AbsenceRequest[]; contracts: EmploymentContract[] }) {
  const groups = useMemo(() => employees.reduce<Record<string, Employee[]>>((result, person) => {
    ;(result[person.role] ??= []).push(person)
    return result
  }, {}), [employees])
  const present = employees.filter((employee) => employee.status === 'Presente').length
  const pending = requests.filter((request) => request.status === 'Pendiente').length
  const upcoming = contracts.filter((contract) => {
    if (!contract.endDate) return false
    const remaining = (new Date(`${contract.endDate}T00:00:00`).getTime() - Date.now()) / 86400000
    return contract.status === 'Vigente' && remaining >= 0 && remaining <= 30
  }).length

  return <>
    <div className="stats-grid"><StatCard label="Personas en plantilla" value={employees.length} detail="En todos los equipos" icon="♙" tone="purple" /><StatCard label="Presentes hoy" value={present} detail={`${Math.round((present / employees.length) * 100)}% de la plantilla`} icon="✓" tone="green" /><StatCard label="Solicitudes pendientes" value={pending} detail="Requieren revisión" icon="◷" tone="orange" /><StatCard label="Contratos por vencer" value={upcoming} detail="En los próximos 30 días" icon="▣" tone="blue" /></div>
    <div className="section-title-row"><div><h2>Equipos por rol</h2><p>Personas agrupadas según su rol en la organización</p></div><span className="soft-chip">{Object.keys(groups).length} equipos</span></div>
    <div className="team-grid">{Object.entries(groups).map(([role, team]) => <section className="team-card" key={role}><div className="team-header"><div><h3>{role}</h3><p>{team.length} {team.length === 1 ? 'persona' : 'personas'}</p></div><span className="team-arrow">↗</span></div><div className="team-members">{team.map((person) => <div className="team-member" key={person.id}><div className={`avatar ${person.id % 2 ? 'avatar-peach' : 'avatar-lilac'}`}>{initials(person.name)}</div><div className="member-data"><b>{person.name}</b><small>{person.jobTitle} · {person.department}</small></div><StatusBadge status={person.status} /></div>)}</div></section>)}</div>
  </>
}

function StatCard({ label, value, detail, icon, tone }: { label: string; value: number; detail: string; icon: string; tone: string }) {
  return <div className="stat-card"><div className={`stat-icon ${tone}`}>{icon}</div><p>{label}</p><div className="stat-value">{value}</div><span>{detail}</span></div>
}

function RequestsView({ kind, requests, employees, busy, ownEmployeeId, onDecision }: { kind: 'Licencia médica' | 'Vacaciones'; requests: AbsenceRequest[]; employees: Employee[]; busy: boolean; ownEmployeeId?: number; onDecision: (id: number, decision: 'Aprobada' | 'Rechazada') => void }) {
  const visible = requests.filter((request) => kind === 'Vacaciones' ? request.type === 'Vacaciones' : request.type !== 'Vacaciones')
  const [page, setPage] = useState(1)
  const [statusFilter, setStatusFilter] = useState('Todos')
  const [areaFilter, setAreaFilter] = useState('Todas')
  const [periodFilter, setPeriodFilter] = useState('Todas')
  const [search, setSearch] = useState('')
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const areas = [...new Set(visible.map((item) => employees.find((employee) => employee.id === item.employeeId)?.department).filter((area): area is string => Boolean(area)))].sort()
  const filtered = visible.filter((item) => {
    const person = employees.find((employee) => employee.id === item.employeeId)
    const start = new Date(`${item.startDate}T00:00:00`)
    const end = new Date(`${item.endDate}T00:00:00`)
    const matchesPeriod = periodFilter === 'Todas' ||
      (periodFilter === 'Próximas' && start > today) ||
      (periodFilter === 'En curso' && start <= today && end >= today) ||
      (periodFilter === 'Finalizadas' && end < today)
    return (statusFilter === 'Todos' || item.status === statusFilter) &&
      (areaFilter === 'Todas' || person?.department === areaFilter) && matchesPeriod &&
      (!search || person?.name.toLocaleLowerCase('es').includes(search.toLocaleLowerCase('es')))
  })
  const { pageItems } = paginate(filtered, page)
  return <div className="data-card">
    <div className="data-card-heading"><div><h2>Solicitudes de {kind === 'Vacaciones' ? 'vacaciones' : 'licencias y permisos'}</h2><p>Revisa el detalle antes de tomar una decisión.</p></div><span className="soft-chip">{filtered.filter((item) => item.status === 'Pendiente').length} pendientes · {filtered.length} solicitudes</span></div>
    {kind === 'Vacaciones' && <div className="user-filters request-filters">
      <label>Buscar persona<input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1) }} placeholder="Nombre del empleado" /></label>
      <label>Área / módulo<select value={areaFilter} onChange={(event) => { setAreaFilter(event.target.value); setPage(1) }}><option>Todas</option>{areas.map((area) => <option key={area}>{area}</option>)}</select></label>
      <label>Estado<select value={statusFilter} onChange={(event) => { setStatusFilter(event.target.value); setPage(1) }}><option>Todos</option><option>Pendiente</option><option>Aprobada</option><option>Rechazada</option><option>Cancelada</option><option>En curso</option><option>Finalizada</option></select></label>
      <label>Período<select value={periodFilter} onChange={(event) => { setPeriodFilter(event.target.value); setPage(1) }}><option>Todas</option><option>Próximas</option><option>En curso</option><option>Finalizadas</option></select></label>
    </div>}
    {filtered.length ? <><div className="table-scroll"><table><thead><tr><th>PERSONA</th><th>TIPO</th><th>PERÍODO</th><th>DÍAS</th><th>ESTADO</th><th>ACCIÓN</th></tr></thead><tbody>{pageItems.map((item) => { const person = employees.find((employee) => employee.id === item.employeeId); return <tr key={item.id}><td><div className="table-person"><div className="avatar avatar-lilac">{initials(person?.name ?? '?')}</div><div><b>{person?.name ?? `Empleado #${item.employeeId}`}</b><small>{person?.department}</small></div></div></td><td>{item.type}<small className="table-secondary">{item.reason}</small></td><td>{formatDate(item.startDate)}<small className="table-secondary">hasta {formatDate(item.endDate)}</small></td><td>{item.days} días</td><td><StatusBadge status={item.status} /></td><td>{item.status === 'Pendiente' && item.employeeId === ownEmployeeId ? <span className="muted">Tu solicitud</span> : item.status === 'Pendiente' ? <div className="row-actions"><button className="approve-button" disabled={busy} onClick={() => onDecision(item.id, 'Aprobada')}>Aprobar</button><button className="reject-button" disabled={busy} onClick={() => onDecision(item.id, 'Rechazada')}>Rechazar</button></div> : <span className="muted">Resuelta</span>}</td></tr> })}</tbody></table></div><Pagination total={filtered.length} page={page} onChange={setPage} /></> : <EmptyState title="No hay solicitudes con estos filtros" text="Prueba con otro estado, período o área." />}
  </div>
}

const emptyPayrollFilters = { minAmount: '', maxAmount: '', fromDate: '', toDate: '' }
const financialStatusLabels: Record<string, string> = { pendiente: 'Pendiente', autorizada: 'Autorizada', rechazada: 'Rechazada' }

function PayrollView({ token, management }: { token: string; management?: Pick<DashboardData, 'employees' | 'contracts'> }) {
 const { employees = [], contracts = [] } = management ?? {}
 const fetchPayrolls = management ? getPayrolls : getMyPayrolls
 const [rows,setRows]=useState<PayrollRequest[]>([]);const [error,setError]=useState('');const [busy,setBusy]=useState(false)
 const [notice,setNotice]=useState('');const [createError,setCreateError]=useState('');const createDialog=useRef<HTMLDialogElement>(null)
 const [page,setPage]=useState(1)
 const [loaded,setLoaded]=useState(false)
 const load=useCallback(()=>fetchPayrolls(token).then(setRows).catch(e=>setError(e instanceof Error?e.message:'No se pudieron cargar las liquidaciones')).finally(()=>setLoaded(true)),[fetchPayrolls,token]);useEffect(()=>{void load()},[load])
 const [filters, setFilters] = useState(emptyPayrollFilters)
 const changeFilter = (field: keyof typeof emptyPayrollFilters, value: string) => {
  setFilters(current => ({ ...current, [field]: value }))
  setPage(1)
 }
 const filteredRows = rows.filter(row =>
  (!filters.minAmount || row.netAmount >= Number(filters.minAmount)) &&
  (!filters.maxAmount || row.netAmount <= Number(filters.maxAmount)) &&
  (!filters.fromDate || row.scheduledPaymentDate >= filters.fromDate) &&
  (!filters.toDate || row.scheduledPaymentDate <= filters.toDate)
 )
 const refresh = async () => {
  setBusy(true)
  setError('')
  try { await load() } finally { setBusy(false) }
 }
 const [employeeId,setEmployeeId]=useState('');const [contractId,setContractId]=useState('')
 const employeeContracts=contracts.filter(c=>String(c.employeeId)===employeeId)
 // Monto en CLP: solo dígitos (sin decimales), máx. 8 dígitos por el límite del backend (< 100.000.000).
 const [netAmount,setNetAmount]=useState('')
 const changeNetAmount=(value:string)=>setNetAmount(value.replace(/\D/g,'').replace(/^0+/,'').slice(0,8))
 const resetSelection=()=>{setEmployeeId('');setContractId('');setNetAmount('')}
 const selectEmployee=(id:string)=>{
  setEmployeeId(id)
  // Preselecciona el contrato vigente; si no hay, pero tiene un único contrato, usa ese.
  const own=contracts.filter(c=>String(c.employeeId)===id)
  const active=own.find(c=>c.status==='Vigente')??(own.length===1?own[0]:undefined)
  setContractId(active?String(active.id):'')
 }
 const openCreate=()=>{setCreateError('');createDialog.current?.showModal()}
 const submit=async(event:FormEvent<HTMLFormElement>)=>{event.preventDefault();const form=event.currentTarget;setBusy(true);setCreateError('');setNotice('');try{await createPayroll(token,Object.fromEntries(new FormData(form)));form.reset();resetSelection();createDialog.current?.close();setNotice('Liquidación creada.');await load()}catch(e){setCreateError(e instanceof Error?e.message:'No se pudo crear la liquidación')}finally{setBusy(false)}}
 const decide=async(id:number,decision:'Aprobada'|'Rechazada')=>{setBusy(true);setError('');try{await decidePayroll(token,id,decision);await load()}catch(e){setError(e instanceof Error?e.message:'No se pudo actualizar')}finally{setBusy(false)}}
 const calculate = async () => {
  setBusy(true)
  setError('')
  setNotice('')
  try {
    const generated = await calculateNextPayrolls(token)
    setNotice(generated.length
      ? `Liquidaciones generadas y enviadas a aprobación: ${generated.length}.`
      : 'No hay próximas liquidaciones mensuales por generar.')
    setPage(1)
    await load()
  } catch (cause) {
    setError(cause instanceof Error ? cause.message : 'No se pudieron calcular las liquidaciones')
  } finally {
    setBusy(false)
  }
 }
 return <div className="data-card">{management && <div className="data-card-heading"><div><h2>Liquidaciones</h2><p>Calcula el próximo pago de los contratos mensuales con una deducción estimada del 20 %.</p></div>
   <div className="row-actions">
     <button className="primary-button" disabled={busy || !loaded} onClick={() => void calculate()}>Calcular liquidaciones</button>
     <button className="text-button" disabled={busy} onClick={openCreate}>Nueva liquidación</button>
   </div>
 </div>}{error&&<div className="alert alert-error">{error}</div>}{notice&&<div role="status" className="alert alert-success">{notice}</div>}
  <div className="payroll-filters" role="group" aria-label="Filtrar liquidaciones">
    <label>Monto desde ($)<input type="number" min="0" step="0.01" value={filters.minAmount} onChange={event => changeFilter('minAmount', event.target.value)} /></label>
    <label>Monto hasta ($)<input type="number" min="0" step="0.01" value={filters.maxAmount} onChange={event => changeFilter('maxAmount', event.target.value)} /></label>
    <label>Pago desde<input type="date" value={filters.fromDate} onChange={event => changeFilter('fromDate', event.target.value)} /></label>
    <label>Pago hasta<input type="date" value={filters.toDate} onChange={event => changeFilter('toDate', event.target.value)} /></label>
    <div className="row-actions">
      <button className="text-button" onClick={() => { setFilters(emptyPayrollFilters); setPage(1) }}>Limpiar filtros</button>
      <button className="text-button" disabled={busy || !loaded} onClick={() => void refresh()}>Actualizar</button>
    </div>
  </div>
  {management && <dialog ref={createDialog} className="vacation-dialog" aria-labelledby="payroll-create-title">
    <form className="people-form" onSubmit={event=>void submit(event)}>
      <h2 id="payroll-create-title">Nueva liquidación</h2>
      <label>Empleado<select name="employeeId" required value={employeeId} onChange={e=>selectEmployee(e.target.value)}><option value="" disabled>Selecciona una persona</option>{employees.map(e=><option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
      <label>Contrato<select name="contractId" required value={contractId} onChange={e=>setContractId(e.target.value)} disabled={!employeeId}>
        <option value="" disabled>{!employeeId?'Primero selecciona una persona':employeeContracts.length?'Selecciona un contrato':'La persona no tiene contratos registrados'}</option>
        {employeeContracts.map(c=><option key={c.id} value={c.id}>Contrato #{c.id} · {c.type} · desde {formatDate(c.startDate)}{c.endDate?` hasta ${formatDate(c.endDate)}`:''} · {c.status}</option>)}
      </select></label>
      <label>Período<input name="period" type="month" required/></label>
      <label>Monto líquido<div className="money-input"><span>$</span><input inputMode="numeric" autoComplete="off" placeholder="0" required value={netAmount?Number(netAmount).toLocaleString('es-CL'):''} onChange={e=>changeNetAmount(e.target.value)}/></div><input type="hidden" name="netAmount" value={netAmount}/></label>
      <label>Fecha programada de pago<input name="scheduledPaymentDate" type="date" required/></label>
      {createError&&<p role="alert" className="alert alert-error">{createError}</p>}
      <button className="primary-button" disabled={busy}>{busy?'Guardando…':'Crear liquidación'}</button>
      <button className="reject-button" type="button" disabled={busy} onClick={()=>{createDialog.current?.close();resetSelection()}}>Cancelar</button>
    </form>
  </dialog>}
  {!loaded ? <div className="table-loading"><span className="spinner"/> Cargando liquidaciones…</div> : filteredRows.length ? <>
    <div className="table-scroll">
      <table>
        <thead><tr>{management && <th>EMPLEADO</th>}<th>PERÍODO</th><th>MONTO</th><th>FECHA PAGO</th><th>ESTADO RRHH</th><th>ESTADO FINANZAS</th>{management && <th>ACCIÓN</th>}</tr></thead>
        <tbody>{paginate(filteredRows, page).pageItems.map(row => <tr key={row.id}>
          {management && <td>{employees.find(e => e.id === row.employeeId)?.name ?? `Empleado #${row.employeeId}`}</td>}
          <td>{row.period}</td>
          <td>${row.netAmount.toLocaleString('es-CL')}</td>
          <td>{formatDate(row.scheduledPaymentDate)}</td>
          <td><StatusBadge status={row.approvalStatus} /></td>
          <td><StatusBadge status={financialStatusLabels[row.financialAuthorizationStatus ?? ''] ?? 'Sin informar'} /></td>
          {management && <td>{row.approvalStatus === 'Pendiente' ? <div className="row-actions">
            <button className="approve-button" disabled={busy} onClick={() => void decide(row.id, 'Aprobada')}>Aprobar</button>
            <button className="reject-button" disabled={busy} onClick={() => void decide(row.id, 'Rechazada')}>Rechazar</button>
          </div> : '—'}</td>}
        </tr>)}</tbody>
      </table>
    </div>
    <Pagination total={filteredRows.length} page={page} onChange={setPage} />
  </> : rows.length
    ? <EmptyState title="Sin coincidencias" text="Ajusta los filtros de monto o fecha de pago." />
    : <EmptyState title="Sin liquidaciones" text="Las solicitudes creadas aparecerán aquí." />}
 </div>
}

function MyVacationsView({ token, employee, requests, onSaved }: { token: string; employee?: Employee; requests: AbsenceRequest[]; onSaved: () => Promise<void> }) {
  const [page, setPage] = useState(1) // antes del return temprano: los hooks no pueden ser condicionales
  if (!employee) return <div className="data-card"><EmptyState title="Sin empleado asociado" text="Tu cuenta no está vinculada a un empleado, por lo que no puedes solicitar vacaciones." /></div>
  const own = requests.filter((request) => request.employeeId === employee.id && request.type === 'Vacaciones')
  const sumDays = (status: AbsenceRequest['status']) => own.filter((request) => request.status === status).reduce((sum, request) => sum + request.days, 0)
  return <>
    <div className="stats-grid"><StatCard label="Saldo disponible" value={employee.vacationDays ?? 0} detail="Días hábiles" icon="☼" tone="purple" /><StatCard label="En revisión" value={sumDays('Pendiente')} detail="Días pendientes de aprobación" icon="◷" tone="orange" /><StatCard label="Aprobados" value={sumDays('Aprobada')} detail="Días hábiles" icon="✓" tone="green" /><StatCard label="Solicitudes" value={own.length} detail="Total realizadas" icon="▤" tone="blue" /></div>
    <div className="data-card"><div className="data-card-heading"><div><h2>Mis solicitudes de vacaciones</h2><p>RRHH revisará cada solicitud y te notificará su resolución.</p></div><VacationForm token={token} employee={employee} onSaved={onSaved} /></div>{own.length ? <><div className="table-scroll"><table><thead><tr><th>PERÍODO</th><th>DÍAS</th><th>MOTIVO</th><th>ESTADO</th></tr></thead><tbody>{paginate(own, page).pageItems.map((item) => <tr key={item.id}><td>{formatDate(item.startDate)}<small className="table-secondary">hasta {formatDate(item.endDate)}</small></td><td>{item.days} días</td><td>{item.reason}</td><td><StatusBadge status={item.status} /></td></tr>)}</tbody></table></div><Pagination total={own.length} page={page} onChange={setPage} /></> : <EmptyState title="Aún no has solicitado vacaciones" text="Tus solicitudes y su estado aparecerán aquí." />}</div>
  </>
}

function MyLeavesView({ token, employee, requests, onSaved }: { token: string; employee?: Employee; requests: AbsenceRequest[]; onSaved: () => Promise<void> }) {
  const [page, setPage] = useState(1) // antes del return temprano: los hooks no pueden ser condicionales
  if (!employee) return <div className="data-card"><EmptyState title="Sin empleado asociado" text="Tu cuenta no está vinculada a un empleado, por lo que no puedes solicitar licencias." /></div>
  const own = requests.filter((request) => request.employeeId === employee.id && request.type !== 'Vacaciones')
  const count = (status: AbsenceRequest['status']) => own.filter((request) => request.status === status).length
  return <>
    <div className="stats-grid"><StatCard label="En revisión" value={count('Pendiente')} detail="Solicitudes pendientes" icon="◷" tone="orange" /><StatCard label="Aprobadas" value={count('Aprobada')} detail="Solicitudes aprobadas" icon="✓" tone="green" /><StatCard label="Rechazadas" value={count('Rechazada')} detail="Solicitudes rechazadas" icon="✕" tone="purple" /><StatCard label="Solicitudes" value={own.length} detail="Total realizadas" icon="▤" tone="blue" /></div>
    <div className="data-card"><div className="data-card-heading"><div><h2>Mis licencias y permisos</h2><p>RRHH revisará cada solicitud y te notificará su resolución.</p></div><LeaveForm token={token} onSaved={onSaved} /></div>{own.length ? <><div className="table-scroll"><table><thead><tr><th>TIPO</th><th>PERÍODO</th><th>DÍAS</th><th>MOTIVO</th><th>ESTADO</th></tr></thead><tbody>{paginate(own, page).pageItems.map((item) => <tr key={item.id}><td>{item.type}</td><td>{formatDate(item.startDate)}<small className="table-secondary">hasta {formatDate(item.endDate)}</small></td><td>{item.days} días</td><td>{item.reason}</td><td><StatusBadge status={item.status} /></td></tr>)}</tbody></table></div><Pagination total={own.length} page={page} onChange={setPage} /></> : <EmptyState title="Aún no has solicitado licencias" text="Tus solicitudes de licencias y permisos, y su estado, aparecerán aquí." />}</div>
  </>
}

function ContractsView({ contracts, employees, busy, canManage, onRenew, onTerminate }: { contracts: EmploymentContract[]; employees: Employee[]; busy: boolean; canManage: boolean; onRenew: (id: number) => void; onTerminate: (id: number) => void }) {
  const [page, setPage] = useState(1)
  const [moduleFilter, setModuleFilter] = useState('Todos')
  const [statusFilter, setStatusFilter] = useState('Todos')
  const [expiryFilter, setExpiryFilter] = useState('Todos')
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const daysUntilExpiry = (contract: EmploymentContract) => contract.endDate
    ? Math.ceil((new Date(`${contract.endDate}T00:00:00`).getTime() - today.getTime()) / 86400000)
    : Infinity
  const nearExpiry = contracts.filter((contract) => contract.status === 'Vigente' && daysUntilExpiry(contract) >= 0 && daysUntilExpiry(contract) <= 30)
  const moduleCodes = [...new Set(contracts.flatMap((contract) => contract.moduleCodes?.length ? contract.moduleCodes : ['sin-modulo']))].sort()
  const moduleNames: Record<string, string> = { compras: 'Compras', inventario: 'Inventario', ventas: 'e-Commerce y Ventas', crm: 'CRM', rrhh: 'Recursos Humanos', logistica: 'Logística', finanzas: 'Finanzas', postventa: 'Postventa', otros: 'Otros', 'sin-modulo': 'Sin módulo asignado' }
  const filtered = contracts.filter((contract) => {
    const days = daysUntilExpiry(contract)
    const matchesExpiry = expiryFilter === 'Todos' ||
      (expiryFilter === 'Por vencer (30 días)' && contract.status === 'Vigente' && days >= 0 && days <= 30) ||
      (expiryFilter === 'Indefinidos' && contract.status === 'Vigente' && !contract.endDate) ||
      (expiryFilter === 'Fecha vencida' && Boolean(contract.endDate) && days < 0)
    const modules = contract.moduleCodes?.length ? contract.moduleCodes : ['sin-modulo']
    return (moduleFilter === 'Todos' || modules.includes(moduleFilter)) &&
      (statusFilter === 'Todos' || (statusFilter === 'Activo' ? contract.status === 'Vigente' : contract.status !== 'Vigente')) && matchesExpiry
  })
  const { pageItems } = paginate(filtered, page)
  return <><div className="contract-alert"><div className="alert-symbol">!</div><div><b>{nearExpiry.length ? `${nearExpiry.length} contrato${nearExpiry.length === 1 ? '' : 's'} próximo${nearExpiry.length === 1 ? '' : 's'} a vencer` : 'Alertas de contratos'}</b><p>{nearExpiry.length ? 'Revisa las fechas de término y gestiona las renovaciones a tiempo.' : 'No hay contratos por vencer en los próximos 30 días.'}</p></div></div><div className="data-card"><div className="data-card-heading"><div><h2>Contratos del equipo</h2><p>Vigencia y estado de los acuerdos laborales.</p></div><span className="soft-chip">{filtered.length} de {contracts.length} contratos</span></div>
    <div className="user-filters request-filters"><label>Módulo<select value={moduleFilter} onChange={(event) => { setModuleFilter(event.target.value); setPage(1) }}><option>Todos</option>{moduleCodes.map((code) => <option key={code} value={code}>{moduleNames[code] ?? code}</option>)}</select></label><label>Estado<select value={statusFilter} onChange={(event) => { setStatusFilter(event.target.value); setPage(1) }}><option>Todos</option><option>Activo</option><option>Inactivo</option></select></label><label>Vigencia<select value={expiryFilter} onChange={(event) => { setExpiryFilter(event.target.value); setPage(1) }}><option>Todos</option><option>Por vencer (30 días)</option><option>Indefinidos</option><option>Fecha vencida</option></select></label></div>
    {filtered.length ? <><div className="table-scroll"><table><thead><tr><th>PERSONA</th><th>MÓDULO</th><th>TIPO</th><th>VIGENCIA</th><th>SUELDO BASE</th><th>ESTADO</th><th>GESTIÓN</th></tr></thead><tbody>{pageItems.map((contract) => { const person = employees.find((employee) => employee.id === contract.employeeId); const days = daysUntilExpiry(contract); const modules = contract.moduleCodes?.length ? contract.moduleCodes : ['sin-modulo']; return <tr key={contract.id}><td><div className="table-person"><div className="avatar avatar-peach">{initials(person?.name ?? '?')}</div><div><b>{person?.name ?? `Empleado #${contract.employeeId}`}</b><small>{person?.jobTitle}</small></div></div></td><td>{modules.map((code) => moduleNames[code] ?? code).join(', ')}</td><td>{contract.type}</td><td>{formatDate(contract.startDate)}<small className="table-secondary">{contract.endDate ? `hasta ${formatDate(contract.endDate)}` : 'indefinido'}</small></td><td>${contract.salary.toLocaleString('es-ES')}</td><td>{days <= 30 && days >= 0 && contract.status === 'Vigente' ? <span className="status-badge status-warning">Vence en {days} días</span> : <StatusBadge status={contract.status} />}</td><td>{canManage && contract.status === 'Vigente' ? <div className="row-actions"><button className="approve-button" disabled={busy} onClick={() => onRenew(contract.id)}>Renovar</button><button className="reject-button" disabled={busy} onClick={() => onTerminate(contract.id)}>Terminar</button></div> : <span className="muted">—</span>}</td></tr> })}</tbody></table></div><Pagination total={filtered.length} page={page} onChange={setPage} /></> : <EmptyState title="No hay contratos con estos filtros" text="Prueba con otro módulo, estado o vigencia." />}
  </div></>
}

function AccountView({ account, logs }: { account: DashboardData['account']; logs: AuditLog[] }) {
  const employee = account.employee
  return <div className="account-grid"><section className="account-card account-hero"><div className="avatar avatar-indigo account-avatar">{initials(employee?.name ?? account.username)}</div><h2>{employee?.name ?? account.username}</h2><p>{employee?.jobTitle ?? account.role}</p><span className="soft-chip">Cuenta del ERP vinculada</span></section><div className="account-column"><section className="account-card"><div className="data-card-heading"><div><h2>Información de la cuenta</h2><p>Identidad de acceso asociada al perfil de empleado.</p></div></div><div className="account-fields"><AccountField label="Usuario ERP" value={account.username} /><AccountField label="Rol de acceso" value={account.role} /><AccountField label="ID de usuario" value={String(account.id)} /><AccountField label="ID de empleado asociado" value={String(account.employeeId)} /><AccountField label="Correo" value={employee?.email ?? '—'} /><AccountField label="Departamento" value={employee?.department ?? '—'} /></div></section><section className="account-card activity-card"><div className="data-card-heading"><div><h2>Actividad reciente</h2><p>Acciones atribuidas a tu usuario del ERP.</p></div></div>{logs.length ? logs.slice(0, 5).map((log) => <div className="activity-row" key={log.id}><span className="activity-dot" /><div><b>{log.action}</b><small>{log.details}</small></div><time>{new Date(log.occurredAt).toLocaleString('es-ES')}</time></div>) : <p className="activity-empty">No hay actividad registrada todavía.</p>}</section></div></div>
}

function AccountField({ label, value }: { label: string; value: string }) {
  return <div className="account-field"><span>{label}</span><b>{value}</b></div>
}

function TerminationView({ token, employees, contracts }: { token:string; employees:Employee[]; contracts:EmploymentContract[] }) {
  const [rows, setRows] = useState<TerminationProcess[]>([])
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [createError, setCreateError] = useState('')
  const [saving, setSaving] = useState(false)
  const [employeeId, setEmployeeId] = useState('')
  const [contractId, setContractId] = useState('')
  const [page, setPage] = useState(1)
  const createDialog = useRef<HTMLDialogElement>(null)
  const employeeContracts = contracts.filter(c => String(c.employeeId) === employeeId)
  const [loaded, setLoaded] = useState(false)
  const load = useCallback(() => getTerminations(token).then(setRows).catch(e => setError(e instanceof Error ? e.message : 'No se pudieron cargar las desvinculaciones')).finally(() => setLoaded(true)), [token])
  useEffect(() => { void load() }, [load])
  const resetSelection = () => { setEmployeeId(''); setContractId('') }
  const openCreate = () => { setCreateError(''); createDialog.current?.showModal() }
  const selectEmployee = (id: string) => {
    setEmployeeId(id)
    // Preselecciona el contrato vigente de la persona, si tiene uno.
    const active = contracts.find(c => String(c.employeeId) === id && c.status === 'Vigente')
    setContractId(active ? String(active.id) : '')
  }
  const submit = async (event:FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    setSaving(true); setCreateError(''); setNotice('')
    try {
      await createTermination(token, { employeeId:Number(data.get('employeeId')), contractId:data.get('contractId') ? Number(data.get('contractId')) : undefined, reason:data.get('reason'), effectiveDate:data.get('effectiveDate'), notes:data.get('notes') || undefined })
      form.reset(); resetSelection(); createDialog.current?.close(); setNotice('Proceso de desvinculación registrado.'); await load()
    } catch (e) {
      setCreateError(e instanceof Error ? e.message : 'No se pudo registrar el proceso')
    } finally {
      setSaving(false)
    }
  }
  return <div className="data-card"><div className="data-card-heading"><div><h2>Procesos de desvinculación</h2><p>Registro persistente de salidas y finiquitos del personal.</p></div><button className="primary-button" onClick={openCreate}>＋ Registrar proceso</button></div>
    {error && <div className="alert alert-error">{error}</div>}
    {notice && <div role="status" className="alert alert-success">{notice}</div>}
    <dialog ref={createDialog} className="vacation-dialog" aria-labelledby="termination-create-title">
      <form className="people-form" onSubmit={event => void submit(event)}>
        <h2 id="termination-create-title">Registrar proceso de desvinculación</h2>
        <label>Empleado<select name="employeeId" required value={employeeId} onChange={e => selectEmployee(e.target.value)}><option value="" disabled>Selecciona una persona</option>{employees.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
        <label>Contrato<select name="contractId" value={contractId} onChange={e => setContractId(e.target.value)} disabled={!employeeId}>
          <option value="">{!employeeId ? 'Primero selecciona una persona' : employeeContracts.length ? 'Sin contrato asociado' : 'La persona no tiene contratos registrados'}</option>
          {employeeContracts.map(c => <option key={c.id} value={c.id}>Contrato #{c.id} · {c.type} · desde {formatDate(c.startDate)}{c.endDate ? ` hasta ${formatDate(c.endDate)}` : ''} · {c.status}</option>)}
        </select></label>
        <label>Motivo<select name="reason" required defaultValue=""><option value="" disabled>Selecciona motivo</option><option>Renuncia</option><option>Término de contrato</option><option>Necesidades de la empresa</option><option>Mutuo acuerdo</option><option>Otro</option></select></label>
        <label>Fecha efectiva<input name="effectiveDate" type="date" required /></label>
        <label>Observaciones<input name="notes" maxLength={1000} /></label>
        {createError && <p role="alert" className="alert alert-error">{createError}</p>}
        <button className="primary-button" disabled={saving}>{saving ? 'Guardando…' : 'Guardar proceso'}</button>
        <button className="reject-button" type="button" disabled={saving} onClick={() => { createDialog.current?.close(); resetSelection() }}>Cancelar</button>
      </form>
    </dialog>
    {!loaded ? <div className="table-loading"><span className="spinner" /> Cargando desvinculaciones…</div> : rows.length ? <><div className="table-scroll"><table><thead><tr><th>EMPLEADO</th><th>MOTIVO</th><th>FECHA EFECTIVA</th><th>ESTADO</th><th>OBSERVACIONES</th></tr></thead><tbody>{paginate(rows, page).pageItems.map(row => <tr key={row.id}><td>{row.employeeName}</td><td>{row.reason}</td><td>{formatDate(row.effectiveDate)}</td><td><StatusBadge status={row.status} /></td><td>{row.notes ?? '—'}</td></tr>)}</tbody></table></div><Pagination total={rows.length} page={page} onChange={setPage} /></> : <EmptyState title="Aún no hay desvinculaciones registradas" text="Los procesos guardados aparecerán en esta lista." />}
  </div>
}

function EmptyState({ title, text }: { title: string; text: string }) {
  return <div className="empty-state"><div className="empty-icon">⌁</div><h3>{title}</h3><p>{text}</p></div>
}

function StatusBadge({ status }: { status: string }) {
  const className = status === 'Presente' || status === 'Aprobada' || status === 'Autorizada' || status === 'Vigente' ? 'status-good' : status === 'Ausente' || status === 'Pendiente' ? 'status-warning' : status === 'Remoto' ? 'status-info' : 'status-muted'
  return <span className={`status-badge ${className}`}><i />{status}</span>
}

function UserAdminView({token,roles,employees,currentEmployeeId,onSaved}:{token:string;roles:string[];employees:Employee[];currentEmployeeId:number;onSaved:()=>Promise<void>}) {
 const [tab,setTab]=useState<'crear'|'gestionar'>('crear')
 return <section className="user-admin-page"><div className="user-admin-tabs" role="tablist"><button role="tab" aria-selected={tab==='crear'} className={tab==='crear'?'active':''} onClick={()=>setTab('crear')}>Crear usuario</button><button role="tab" aria-selected={tab==='gestionar'} className={tab==='gestionar'?'active':''} onClick={()=>setTab('gestionar')}>Usuarios y roles</button></div>
 {tab==='crear'?<UserForm token={token} roles={roles} employees={employees} onSaved={onSaved}/>:<UserManagement key={employees.filter(e=>e.hasUser).length} token={token} roles={roles} currentEmployeeId={currentEmployeeId} onSaved={onSaved}/>}
 </section>
}

export default App
