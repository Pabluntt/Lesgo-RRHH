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
  moduleCodes?: string[]
  cargoIds?:number[]
  status: 'Vigente' | 'Terminado' | 'Terminado anticipadamente'
}

export interface JobCatalogItem {
  id:number
  name:string
  departmentId:number
  department:string
  moduleCode:string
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
  status: 'Recibido' | 'En revisión' | 'Entrevista' | 'Seleccionado' | 'Contratado' | 'Rechazado'
  notes?: string
  interviews: ApplicantInterview[]
}

// Solicitud de pago que RRHH entrega a Finanzas (Input acordado en la integración).
export interface PayrollRequest {
  id: number
  employeeId: number
  contractId: number
  // Mes remunerado en formato 'YYYY-MM'.
  period: string
  netAmount: number
  scheduledPaymentDate: string
  approvalStatus: 'Pendiente' | 'Aprobada' | 'Rechazada'
}

// Liquidación completa (rrhh.liquidacion): la solicitud más la respuesta que completa Finanzas.
export interface Payroll extends PayrollRequest {
  financialOperationId?: string
  financialAuthorizationStatus?: string
  paidAmount?: number
  paymentExecutionDate?: string
  financialMovementId?: string
  rejectionReason?: string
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

export interface ModuleAuditInput {
  employeeId: number
  action: string
  entity: string
  recordId: string | number
  previousValue?: unknown
  newValue?: unknown
  ipAddress?: string | null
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

export interface ManagedUser {
  id: number
  name: string
  email: string
  role: string
  roles: string[]
  status: 'activo' | 'inactivo' | 'bloqueado'
  employeeStatus: 'activo' | 'inactivo'
  lastLogin?: string
}


export type CapabilityReason = 'ELIGIBLE' | 'EMPLOYEE_NOT_FOUND' | 'EMPLOYEE_INACTIVE' | 'NO_USER_ACCOUNT' | 'USER_INACTIVE' | 'ROLE_NOT_ASSIGNED'

export interface ModuleUser {
  employeeId: number
  name: string
  roles: string[]
}

// Indicadores de RRHH (rrhh.kpi_definicion + vistas rrhh.vw_kpi_*, ver sql/12_kpis_vistas.sql).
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

export interface KpiMonth {
  period: string
  headcount: number
  hires: number
  exits: number
  turnoverRate: number
  absenteeismRate: number
  payrollCost: number
}

export interface KpiDepartment {
  department: string
  headcount: number
  payrollCost: number
  absenteeismRate: number
  exits12m: number
}

export interface KpiDashboard {
  calculatedAt: string
  kpis: KpiValue[]
  monthly: KpiMonth[]
  departments: KpiDepartment[]
}
