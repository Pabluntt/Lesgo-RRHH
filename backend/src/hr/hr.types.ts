export interface Employee {
  rut?: string
  vacationDays?: number
  profileComplete?: boolean
  hasUser?: boolean
  surname?: string
  birthDate?: string
  phone?: string
  address?: string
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
  status: 'Vigente' | 'Terminado' | 'Terminado anticipadamente'
}

export interface ApplicantInterview {
  id: number
  applicantId: number
  interviewerId?: number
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
  status: 'Recibido' | 'En revisión' | 'Entrevista' | 'Seleccionado' | 'Rechazado'
  notes?: string
  interviews: ApplicantInterview[]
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

export interface ManagedUser {
  id: number
  name: string
  email: string
  role: string
  status: 'activo' | 'inactivo' | 'bloqueado'
  lastLogin?: string
}


export type CapabilityReason = 'ELIGIBLE' | 'EMPLOYEE_NOT_FOUND' | 'EMPLOYEE_INACTIVE' | 'NO_USER_ACCOUNT' | 'USER_INACTIVE' | 'ROLE_NOT_ASSIGNED'

export interface ModuleUser {
  employeeId: number
  name: string
  roles: string[]
}
