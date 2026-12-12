const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:3000'

export interface SessionUser {
  id: number
  username: string
  role: string
  roles?:string[]
  employeeId: number
  inactive?: boolean
}

export interface Employee {
  rut?: string
  vacationDays?: number
  profileComplete?: boolean
  hasUser?: boolean
  id: number
  name: string
  email: string
  department: string
  jobTitle: string
  role: string
  status: 'Presente' | 'Ausente' | 'Remoto'
}

export interface AbsenceRequest {
  id: number
  employeeId: number
  // Nombre de tipo_ausencia; 'Vacaciones' se trata aparte del resto de licencias y permisos.
  type: string
  startDate: string
  endDate: string
  days: number
  reason: string
  status: 'Pendiente' | 'Aprobada' | 'Rechazada' | 'Cancelada' | 'En curso' | 'Finalizada'
}

export interface EmploymentContract {
  id: number
  employeeId: number
  startDate: string
  endDate?: string
  type: string
  salary: number
  moduleCodes?: string[]
  status: 'Vigente' | 'Terminado' | 'Terminado anticipadamente'
}
export interface JobCatalogItem { id:number;name:string;departmentId:number;department:string;moduleCode:string }

export interface ApplicantInterview {
  id: number
  applicantId: number
  interviewerId: number
  scheduledAt: string
  type: 'Inicial' | 'Técnica' | 'Final'
  interviewer: string
  modality: 'Remota' | 'Presencial'
  notes?: string
  status: 'Programada' | 'Realizada' | 'Cancelada'
}

export interface Applicant {
  id: number
  name: string
  surname: string
  email: string
  phone?: string
  position: string
  appliedAt: string
  status: 'Recibido' | 'En revisión' | 'Entrevista' | 'Seleccionado' | 'Contratado' | 'Rechazado'
  notes?: string
  interviews: ApplicantInterview[]
}

export interface Interviewer {
  id: number
  name: string
}

export interface AuditLog {
  id: number
  userId: number
  username: string
  employeeId: number
  action: string
  details: string
  occurredAt: string
}

export interface TerminationProcess {
  id: number
  employeeId: number
  employeeName: string
  contractId?: number
  reason: string
  effectiveDate: string
  status: 'Pendiente' | 'En proceso' | 'Finalizado' | 'Cancelado'
  notes?: string
  createdAt: string
}
export interface PayrollRequest {
  id: number
  employeeId: number
  contractId: number
  period: string
  netAmount: number
  scheduledPaymentDate: string
  approvalStatus: 'Pendiente' | 'Aprobada' | 'Rechazada'
  financialAuthorizationStatus?: string
}

export interface DashboardData {
  roles: string[]
  employees: Employee[]
  requests: AbsenceRequest[]
  contracts: EmploymentContract[]
  logs: AuditLog[]
  account: SessionUser & { employee?: Employee }
}

export async function request<T>(path: string, token: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...init.headers,
    },
  })
  if (!response.ok) {
    const payload = await response.json().catch(() => null)
    throw new Error(payload?.message ?? 'No se pudo completar la operación')
  }
  return response.json() as Promise<T>
}

export async function login(username: string, password: string) {
  const response = await fetch(`${API_URL}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  })
  if (!response.ok) {
    const payload = await response.json().catch(() => null)
    throw new Error(payload?.message ?? 'Usuario o contraseña incorrectos')
  }
  return response.json() as Promise<{ accessToken: string; user: SessionUser }>
}

export const getDashboard = (token: string) => request<DashboardData>('/hr/dashboard', token)
export const getAbsenceTypes = (token:string) => request<{name:string;requiresDocument:boolean}[]>('/hr/absence-types',token)
export const createAbsence = (token:string,body:object) => request<AbsenceRequest>('/hr/requests',token,{method:'POST',body:JSON.stringify(body)})
export const authorizeModuleAccess = (token: string, moduleId: string) =>
  request<{ moduleId: string; allowed: true }>(`/auth/modules/${encodeURIComponent(moduleId)}/access`, token)

export const createEmployee = (token: string, body: object) => request<{ id: number }>('/hr/employees', token, { method: 'POST', body: JSON.stringify(body) })
export const createEmployeeFromApplicant = (token: string, applicantId: number, body: object) => request<{ id: number }>(`/hr/applicants/${applicantId}/employee`, token, { method: 'POST', body: JSON.stringify(body) })
export const createUser = (token: string, body: object) => request('/hr/users', token, { method: 'POST', body: JSON.stringify(body) })

export interface ManagedUser {
  id: number
  name: string
  email: string
  role: string
  roles:string[]
  status: 'activo' | 'inactivo' | 'bloqueado'
  employeeStatus: 'activo' | 'inactivo'
  lastLogin?: string
}

export const getManagedUsers = (token: string) => request<ManagedUser[]>('/hr/users', token)
export const updateManagedUser = (token: string, id: number, body: { role?: string; roles?:string[]; status?: ManagedUser['status']; employeeStatus?: ManagedUser['employeeStatus']; password?: string }) =>
  request<ManagedUser>(`/hr/users/${id}`, token, { method: 'PATCH', body: JSON.stringify(body) })

export const createContract = (token: string, body: object) => request<EmploymentContract>('/hr/contracts', token, { method: 'POST', body: JSON.stringify(body) })
export const getJobCatalog = (token:string,module?:string) => request<JobCatalogItem[]>(`/hr/job-catalog${module?`?module=${encodeURIComponent(module)}`:''}`,token)
export const getApplicants = (token: string) => request<Applicant[]>('/hr/applicants', token)
export const createApplicant = (token:string, body:object) => request<Applicant>('/hr/applicants',token,{method:'POST',body:JSON.stringify(body)})
export const updateApplicantStatus = (token:string,id:number,status:Applicant['status']) => request<Applicant>(`/hr/applicants/${id}/status`,token,{method:'PATCH',body:JSON.stringify({status})})
export const getInterviewers = (token: string) => request<Interviewer[]>('/hr/interviewers', token)
export const scheduleApplicantInterview = (token: string, id: number, body: object) => request<ApplicantInterview>(`/hr/applicants/${id}/interviews`, token, { method: 'POST', body: JSON.stringify(body) })

export const decideRequest = (token: string, id: number, decision: 'Aprobada' | 'Rechazada', reason?: string) =>
  request<AbsenceRequest>(`/hr/requests/${id}/decision`, token, {
    method: 'POST',
    body: JSON.stringify({ decision, reason }),
  })

export const getTerminations = (token: string) => request<TerminationProcess[]>('/hr/terminations', token)
export const createTermination = (token: string, body: object) => request<TerminationProcess>('/hr/terminations', token, { method: 'POST', body: JSON.stringify(body) })
export const getPayrolls = (token:string) => request<PayrollRequest[]>('/hr/liquidaciones',token)
export const getMyPayrolls = (token: string) => request<PayrollRequest[]>('/hr/liquidaciones/mias', token)
export const calculateNextPayrolls = (token: string) => request<PayrollRequest[]>('/hr/liquidaciones/calcular', token, { method: 'POST' })
export const createPayroll = (token:string,body:object) => request<PayrollRequest>('/hr/liquidaciones',token,{method:'POST',body:JSON.stringify(body)})
export const decidePayroll = (token:string,id:number,decision:'Aprobada'|'Rechazada') => request<PayrollRequest>(`/hr/liquidaciones/${id}/decision`,token,{method:'POST',body:JSON.stringify({decision})})

export const renewContract = (token: string, id: number) =>
  request<EmploymentContract>(`/hr/contracts/${id}/renew`, token, { method: 'POST' })

export const terminateContract = (token: string, id: number) =>
  request<EmploymentContract>(`/hr/contracts/${id}/terminate`, token, { method: 'POST' })

// Indicadores de RRHH (GET /hr/kpis, calculados por las vistas rrhh.vw_kpi_*).
export interface KpiValue {
  code: string
  name: string
  level: 'estrategico' | 'tactico'
  description: string
  formula: string
  unit: 'personas' | 'porcentaje' | 'clp' | 'dias' | 'anios' | 'cantidad' | 'horas'
  value: number
  target: number | null
  direction: 'menor_mejor' | 'mayor_mejor' | 'informativo'
  frequency: string
  source: string
  detail: string | null
  meetsTarget: boolean | null
}
export interface KpiMonth { period: string; headcount: number; hires: number; exits: number; turnoverRate: number; absenteeismRate: number; payrollCost: number }
export interface KpiDepartment { department: string; headcount: number; payrollCost: number; absenteeismRate: number; exits12m: number }
export interface KpiDashboard { calculatedAt: string; kpis: KpiValue[]; monthly: KpiMonth[]; departments: KpiDepartment[] }
export const getKpis = (token: string) => request<KpiDashboard>('/hr/kpis', token)
