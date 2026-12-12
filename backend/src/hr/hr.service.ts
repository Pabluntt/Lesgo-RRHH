import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common'
import { isIP } from 'node:net'
import { businessDays, date, email, hasAnyRole, managerRoles, readerRoles, rut, staffRoles, text } from './validation'
import { AuthenticatedUser } from '../auth/auth.types'
import { AbsenceRequest, Applicant, ApplicantInterview, AuditLog, Employee, EmploymentContract, JobCatalogItem, ModuleAuditInput, PayrollRequest, TerminationProcess } from './hr.types'
import { HrRepository } from './hr.repository'
import { MODULE_ROLE_MAP } from './module-roles'

const financeRoles = MODULE_ROLE_MAP.finanzas

const today = new Date()
const asDate = (offsetDays: number) => {
  const date = new Date(today)
  date.setDate(date.getDate() + offsetDays)
  return date.toISOString().slice(0, 10)
}

function validateAuditValue(value: unknown, label: string) {
  if (value === undefined || value === null) return value
  let encoded: string | undefined
  try {
    encoded = JSON.stringify(value)
  } catch {
    throw new BadRequestException(`${label} no contiene JSON válido`)
  }
  if (encoded === undefined || Buffer.byteLength(encoded, 'utf8') > 16_384) {
    throw new BadRequestException(`${label} supera el máximo de 16 KB`)
  }
  return value
}

function santiagoDate() {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date())
  const part = (type: 'year' | 'month' | 'day') => parts.find(item => item.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')}`
}

@Injectable()
export class HrService {
  constructor(private readonly repository: HrRepository) {}
  private readonly logger = new Logger(HrService.name)

  // Datos de demostración en memoria: se reemplazarán por repositorios y BD.
  // Ya persisten en BD: cuentas creadas, perfil inicial y solicitudes de vacaciones de usuarios de BD.
  private readonly employees: Employee[] = [
    { id: 1, name: 'Alexandra Reyes', email: 'admin@lesgo.test', department: 'Recursos Humanos', jobTitle: 'Administradora', role: 'Administración', status: 'Presente' },
    { id: 2, name: 'Mateo Silva', email: 'mateo@lesgo.test', department: 'Tecnología', jobTitle: 'Desarrollador', role: 'Tecnología', status: 'Presente' },
    { id: 3, name: 'Camila Torres', email: 'camila@lesgo.test', department: 'Tecnología', jobTitle: 'Diseñadora UX', role: 'Tecnología', status: 'Remoto' },
    { id: 4, name: 'Diego Herrera', email: 'diego@lesgo.test', department: 'Operaciones', jobTitle: 'Analista', role: 'Operaciones', status: 'Presente' },
    { id: 5, name: 'Valentina Cruz', email: 'valentina@lesgo.test', department: 'Operaciones', jobTitle: 'Coordinadora', role: 'Operaciones', status: 'Ausente' },
    { id: 6, name: 'Sofía Méndez', email: 'sofia@lesgo.test', department: 'Recursos Humanos', jobTitle: 'People Partner', role: 'Recursos Humanos', status: 'Presente' },
  ]

  private readonly requests: AbsenceRequest[] = [
    { id: 1, employeeId: 2, type: 'Vacaciones', startDate: asDate(12), endDate: asDate(19), days: 6, reason: 'Viaje familiar', status: 'Pendiente' },
    { id: 2, employeeId: 4, type: 'Licencia médica', startDate: asDate(1), endDate: asDate(3), days: 3, reason: 'Reposo médico', status: 'Pendiente' },
    { id: 3, employeeId: 5, type: 'Permiso', startDate: asDate(-8), endDate: asDate(-8), days: 1, reason: 'Trámite personal', status: 'Aprobada' },
  ]

  private readonly contracts: EmploymentContract[] = [
    { id: 1, employeeId: 2, startDate: asDate(-330), endDate: asDate(18), type: 'Plazo fijo', salary: 2450, status: 'Vigente' },
    { id: 2, employeeId: 3, startDate: asDate(-210), endDate: asDate(75), type: 'Indefinido', salary: 2800, status: 'Vigente' },
    { id: 3, employeeId: 4, startDate: asDate(-400), endDate: asDate(-12), type: 'Plazo fijo', salary: 2200, status: 'Vigente' },
    { id: 4, employeeId: 6, startDate: asDate(-150), endDate: asDate(150), type: 'Indefinido', salary: 2600, status: 'Vigente' },
  ]

  private readonly logs: AuditLog[] = []
  private nextLogId = 1
  private statusCheckTimer?: NodeJS.Timeout

  onModuleInit() {
    this.employees.forEach((employee, index) => {
      employee.rut = `${String(index + 1).repeat(8)}-${index + 1}`
      employee.vacationDays = 15
      employee.profileComplete = true
    })
    this.requests.filter(item => item.type === 'Vacaciones').forEach(item => { item.days = businessDays(item.startDate, item.endDate) })
    this.finalizeExpiredContracts()
    void this.runDailyStatusChecks()
    this.statusCheckTimer = setInterval(() => void this.runDailyStatusChecks(), 24 * 60 * 60 * 1000)
  }

  onModuleDestroy() {
    if (this.statusCheckTimer) clearInterval(this.statusCheckTimer)
  }

  private async runDailyStatusChecks() {
    try {
      const result = await this.repository.runDailyStatusChecks()
      const changed = Object.values(result).reduce((sum, count) => sum + count, 0)
      if (changed) this.logger.log(`Chequeo diario RRHH: ${JSON.stringify(result)}`)
    } catch (error) {
      this.logger.error('Falló el chequeo diario de contratos, empleados, usuarios y vacaciones', error instanceof Error ? error.stack : String(error))
    }
  }

  async getDashboard(user: AuthenticatedUser) {
    const roles = await this.repository.roles()
    if (user.source === 'db') return this.getDatabaseDashboard(user, roles)
    this.finalizeExpiredContracts()
    const staff = hasAnyRole(user, staffRoles)
    const reader = hasAnyRole(user, readerRoles)
    const storedEmployees = reader ? await this.repository.employees() : []
    const baseEmployees = storedEmployees.length ? storedEmployees : this.employees
    const employees = baseEmployees.map((employee) => {
      const approvedAbsence = this.requests.some((request) =>
        request.employeeId === employee.id
        && (request.status === 'Aprobada' || request.status === 'En curso')
        && request.startDate <= asDate(0)
        && request.endDate >= asDate(0),
      )
      return approvedAbsence ? { ...employee, status: 'Ausente' as const } : employee
    })
    const manager = hasAnyRole(user, managerRoles)
    const storedContracts = reader ? await this.repository.contracts() : []
    return {
      roles,
      employees: (reader ? employees : employees.filter(item => item.id === user.employeeId)).map(item => ({ ...item, vacationDays: this.availableDays(item.id) })),
      requests: staff ? this.requests : this.requests.filter(item => item.employeeId === user.employeeId),
      contracts: reader ? (storedContracts.length ? storedContracts : this.contracts) : this.contracts.filter(item => item.employeeId === user.employeeId),
      logs: manager ? this.logs : this.logs.filter(item => item.userId === user.id),
      account: {
        ...user,
        employee: employees.find((employee) => employee.id === user.employeeId),
      },
    }
  }

  async getApplicants(user: AuthenticatedUser): Promise<Applicant[]> {
    await this.requireStaff(user)
    return this.repository.applicants()
  }

  async getJobCatalog(module:string|undefined,user:AuthenticatedUser):Promise<JobCatalogItem[]> {
    await this.requireManager(user)
    return this.repository.jobCatalog(module)
  }

  async createApplicant(body: {name:string;surname:string;email:string;phone?:string;position:string;notes?:string}, user:AuthenticatedUser) {
    await this.requireStaff(user)
    const data = { name:text(body.name,'Nombre',100), surname:text(body.surname,'Apellido',100), email:email(body.email),
      phone:body.phone ? text(body.phone,'Teléfono',30) : undefined, position:text(body.position,'Cargo',120), notes:body.notes ? text(body.notes,'Observaciones',1000) : undefined }
    const id = await this.repository.createApplicant(data,user.source === 'db' ? user.employeeId : null)
    this.addLog(user,'Registró postulante',`Postulante #${id}: ${data.name} ${data.surname}`)
    return (await this.repository.applicants()).find(item => item.id === id)
  }

  async submitPublicApplicant(body:unknown) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new BadRequestException('El cuerpo de la postulación no es válido')
    const input = body as Record<string, unknown>
    const name=text(input.name,'Nombre',100)
    const surname=text(input.surname,'Apellido',100)
    const applicantEmail=email(input.email)
    const position=text(input.position,'Cargo al que postulas',120)
    const phone=input.phone === undefined || input.phone === null || input.phone === '' ? undefined : text(input.phone,'Teléfono',30)
    const notes=input.notes === undefined || input.notes === null || input.notes === '' ? undefined : text(input.notes,'Motivación',1000)
    const id=await this.repository.createApplicant({name,surname,email:applicantEmail,phone,position,notes},null)
    return {id,status:'Recibido' as const,message:'Postulación recibida correctamente.'}
  }

  async createModuleAudit(moduleId: string, body: unknown) {
    if (!Object.prototype.hasOwnProperty.call(MODULE_ROLE_MAP, moduleId)) throw new BadRequestException('Módulo inválido')
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new BadRequestException('El cuerpo de auditoría no es válido')
    const input = body as Partial<ModuleAuditInput>
    const employeeId = input.employeeId
    if (typeof employeeId !== 'number' || !Number.isSafeInteger(employeeId) || employeeId < 1) {
      throw new BadRequestException('El ID de empleado debe ser un entero positivo')
    }
    if (!(await this.repository.employeeExists(employeeId))) {
      throw new BadRequestException('El empleado indicado no existe en RRHH')
    }

    const action = text(input.action, 'Acción', 50)
    const sourceEntity = text(input.entity, 'Entidad', 80)
    const entity = `${moduleId}:${sourceEntity}`
    if (typeof input.recordId !== 'string' && (typeof input.recordId !== 'number' || !Number.isSafeInteger(input.recordId))) {
      throw new BadRequestException('El ID de registro debe ser texto o un entero seguro')
    }
    const recordId = String(input.recordId).trim()
    if (!recordId || recordId.length > 100) throw new BadRequestException('El ID de registro es obligatorio y admite hasta 100 caracteres')
    if ((input.previousValue === undefined || input.previousValue === null)
      && (input.newValue === undefined || input.newValue === null)) {
      throw new BadRequestException('Indica al menos el valor anterior o el valor nuevo')
    }
    const previousValue = validateAuditValue(input.previousValue, 'El valor anterior')
    const newValue = validateAuditValue(input.newValue, 'El valor nuevo')
    const ipAddress = input.ipAddress == null ? null : text(input.ipAddress, 'Dirección IP', 45)
    if (ipAddress !== null && !isIP(ipAddress)) throw new BadRequestException('La dirección IP debe ser IPv4 o IPv6')
    const created = await this.repository.createModuleAudit({
      employeeId, action, entity, recordId, previousValue, newValue, ipAddress,
    })
    return { ...created, moduleId, employeeId, action, entity, recordId, ipAddress }
  }

  async updateApplicantStatus(id:number, status:Applicant['status'], user:AuthenticatedUser) {
    await this.requireStaff(user)
    if (!['Recibido','En revisión','Entrevista','Seleccionado','Contratado','Rechazado'].includes(status)) throw new BadRequestException('Estado de postulante inválido')
    const applicant = await this.repository.updateApplicantStatus(id,status,user.source === 'db' ? user.employeeId : null)
    this.addLog(user,'Actualizó postulante',`Postulante #${id}: ${status}`)
    return applicant
  }

  async getInterviewers(user: AuthenticatedUser) {
    await this.requireStaff(user)
    return this.repository.interviewers()
  }

  async createApplicantInterview(id: number, body: { scheduledAt: string; type: ApplicantInterview['type']; interviewerId: number; modality: ApplicantInterview['modality']; notes?: string }, user: AuthenticatedUser) {
    await this.requireStaff(user)
    if (typeof body.scheduledAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(body.scheduledAt) || !Number.isFinite(Date.parse(body.scheduledAt))) {
      throw new BadRequestException('Indica una fecha y hora válidas para la entrevista')
    }
    if (Date.parse(body.scheduledAt) <= Date.now()) throw new BadRequestException('La entrevista debe quedar agendada para una fecha futura')
    if (!['Inicial', 'Técnica', 'Final'].includes(body.type)) throw new BadRequestException('Tipo de entrevista inválido')
    if (!['Remota', 'Presencial'].includes(body.modality)) throw new BadRequestException('Modalidad de entrevista inválida')
    const interviewerId = Number(body.interviewerId)
    if (!Number.isInteger(interviewerId) || interviewerId < 1) throw new BadRequestException('Selecciona un empleado como entrevistador')
    const data = {
      scheduledAt: body.scheduledAt, type: body.type,
      interviewerId, modality: body.modality,
      notes: body.notes ? text(body.notes, 'Observaciones', 1000) : undefined,
    }
    const interview = await this.repository.createApplicantInterview(id, data, user.source === 'db' ? user.employeeId : null)
    this.addLog(user, 'Agendó entrevista', `Postulante #${id}, fecha ${data.scheduledAt}`)
    return interview
  }

  // Usuarios reales ven únicamente información persistida en la base de datos.
  private async getDatabaseDashboard(user: AuthenticatedUser, roles: string[]) {
    const limited = Boolean(user.inactive && !hasAnyRole(user, ['Administrador']))
    const staff = !limited && hasAnyRole(user, staffRoles)
    const reader = !limited && hasAnyRole(user, readerRoles)
    const manager = !limited && hasAnyRole(user, managerRoles)
    const [self, ownRequests, logs] = await Promise.all([
      this.repository.employee(user.employeeId),
      this.repository.requests(user.employeeId),
      this.repository.recentAudit(manager ? undefined : user.employeeId),
    ])
    let storedEmployees: Employee[] = []
    let storedContracts: EmploymentContract[] = []
    if (reader) [storedEmployees, storedContracts] = await Promise.all([this.repository.employees(), this.repository.contracts()])
    const selfList = self ? [self] : []
    return {
      roles,
      employees: reader ? storedEmployees : selfList,
      requests: staff ? await this.repository.allRequests() : ownRequests,
      contracts: reader ? storedContracts : [],
      logs,
      account: { ...user, employee: self },
    }
  }

  async createEmployee(body: { email: string; name: string; surname: string; rut: string; phone?: string; address?: string; birthDate?: string; hireDate: string }, user: AuthenticatedUser) {
    await this.requireStaff(user)
    const data = {
      email: email(body.email), name: text(body.name, 'Nombre'), surname: text(body.surname, 'Apellido'),
      rut: rut(body.rut), phone: body.phone ? text(body.phone, 'Teléfono', 30) : undefined,
      address: body.address ? text(body.address, 'Dirección', 255) : undefined,
      birthDate: body.birthDate ? date(body.birthDate) : undefined, hireDate: date(body.hireDate),
    }
    const id = await this.repository.createEmployee(data, user.source === 'db' ? user.employeeId : null)
    this.addLog(user, 'Creó empleado', `Empleado #${id}: ${data.name} ${data.surname}`)
    return { id, ...data, profileComplete: Boolean(data.phone && data.address && data.birthDate) }
  }

  async createEmployeeFromApplicant(applicantId: number, body: { email: string; name: string; surname: string; rut: string; phone?: string; address?: string; birthDate?: string; hireDate: string }, user: AuthenticatedUser) {
    await this.requireStaff(user)
    const data = {
      email: email(body.email), name: text(body.name, 'Nombre'), surname: text(body.surname, 'Apellido'),
      rut: rut(body.rut), phone: body.phone ? text(body.phone, 'Teléfono', 30) : undefined,
      address: body.address ? text(body.address, 'Dirección', 255) : undefined,
      birthDate: body.birthDate ? date(body.birthDate) : undefined, hireDate: date(body.hireDate),
    }
    const id = await this.repository.createEmployeeFromApplicant(applicantId, data, user.source === 'db' ? user.employeeId : null)
    this.addLog(user, 'Incorporó postulante como empleado', `Postulante #${applicantId} → empleado #${id}`)
    return { id, ...data, profileComplete: Boolean(data.phone && data.address && data.birthDate) }
  }

  async createContract(body: { employeeId: number; startDate: string; endDate?: string; type: string; salary:number; cargoIds:number[]; schedule?: string; payPeriod?: string }, user: AuthenticatedUser) {
    await this.requireManager(user)
    const employeeId = Number(body.employeeId)
    if (!Number.isInteger(employeeId) || employeeId < 1) throw new BadRequestException('Selecciona un empleado válido')
    const salary=Number(body.salary)
    if(!Number.isFinite(salary)||salary<=0||salary>=1e8) throw new BadRequestException('El sueldo debe ser mayor que cero')
    if (!Array.isArray(body.cargoIds) || body.cargoIds.length === 0 || body.cargoIds.some(id=>!Number.isInteger(Number(id))||Number(id)<1)) throw new BadRequestException('Selecciona al menos un cargo válido')
    const data = {
      employeeId, startDate: date(body.startDate), endDate: body.endDate ? date(body.endDate) : undefined,
      type: text(body.type, 'Tipo de contrato', 50), salary, cargoIds:[...new Set(body.cargoIds.map(Number))],
      schedule: body.schedule ? text(body.schedule, 'Jornada', 100) : undefined,
      payPeriod: body.payPeriod ? text(body.payPeriod, 'Período de pago', 20) : undefined,
    }
    if (data.endDate && data.endDate < data.startDate) throw new BadRequestException('El término no puede ser anterior al inicio')
    const id = await this.repository.createContract(data, user.source === 'db' ? user.employeeId : null)
    this.addLog(user, 'Creó contrato', `Contrato #${id}, empleado #${employeeId}`)
    const contract=(await this.repository.contracts()).find(item=>item.id===id)
    return contract ?? { id, employeeId, startDate:data.startDate, endDate:data.endDate, type:data.type, salary:data.salary, status:'Vigente' as const }
  }

  // La integración de Finanzas solo consulta liquidaciones aprobadas.
  async getPayrolls(status: string | undefined, user: AuthenticatedUser): Promise<PayrollRequest[]> {
    if (user.inactive && !hasAnyRole(user, ['Administrador'])) {
      throw new ForbiddenException('Tu usuario está inactivo y solo puede consultar sus gestiones personales')
    }
    const normalized = status?.toLowerCase()
    if (normalized !== undefined && !['pendiente', 'aprobada', 'rechazada'].includes(normalized)) throw new BadRequestException('Estado inválido: usa pendiente, aprobada o rechazada')
    if (!hasAnyRole(user, managerRoles) && !(normalized === 'aprobada' && hasAnyRole(user, financeRoles))) {
      throw new ForbiddenException('No tienes permiso para consultar liquidaciones de otros empleados')
    }
    return this.repository.payrollRequests(normalized)
  }

  async getMyPayrolls(user: AuthenticatedUser): Promise<PayrollRequest[]> {
    if (user.source !== 'db' || !Number.isInteger(user.employeeId) || user.employeeId < 1) return []
    return this.repository.payrollRequests(undefined, user.employeeId)
  }

  async createPayroll(body: { employeeId: number; contractId: number; period: string; netAmount: number; scheduledPaymentDate: string }, user: AuthenticatedUser) {
    await this.requireManager(user)
    const employeeId = Number(body.employeeId)
    const contractId = Number(body.contractId)
    const netAmount = Number(body.netAmount)
    if (!Number.isInteger(employeeId) || employeeId < 1) throw new BadRequestException('Selecciona un empleado válido')
    if (!Number.isInteger(contractId) || contractId < 1) throw new BadRequestException('Selecciona un contrato válido')
    if (typeof body.period !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(body.period)) throw new BadRequestException('Período inválido: utiliza YYYY-MM')
    // NUMERIC(10,2): máximo 99.999.999,99.
    if (!Number.isFinite(netAmount) || netAmount <= 0 || netAmount >= 1e8) throw new BadRequestException('El monto líquido debe ser mayor que cero y menor que 100.000.000')
    const data = { employeeId, contractId, period: body.period, netAmount: Math.round(netAmount * 100) / 100, scheduledPaymentDate: date(body.scheduledPaymentDate) }
    const payroll = await this.repository.createPayroll(data, user.source === 'db' ? user.employeeId : null)
    this.addLog(user, 'Creó liquidación', `Liquidación #${payroll.id}, empleado #${employeeId}, período ${data.period}`)
    return payroll
  }

  async calculateNextPayrolls(user: AuthenticatedUser) {
    await this.requireManager(user)
    const payrolls = await this.repository.calculateNextPayrolls(user.source === 'db' ? user.employeeId : null)
    this.addLog(user, 'Calculó liquidaciones', `${payrolls.length} liquidaciones generadas`)
    return payrolls
  }

  async decidePayroll(id: number, decision: 'Aprobada' | 'Rechazada', user: AuthenticatedUser) {
    await this.requireManager(user)
    if (decision !== 'Aprobada' && decision !== 'Rechazada') throw new BadRequestException('La decisión debe ser Aprobada o Rechazada')
    const payroll = await this.repository.decidePayroll(id, decision === 'Aprobada' ? 'aprobada' : 'rechazada', user.source === 'db' ? user.employeeId : null)
    this.addLog(user, `${decision} liquidación`, `Liquidación #${id}`)
    return payroll
  }

  // Temporal con JWT: pasará a module-api (clave de Finanzas) cuando esa integración esté lista.
  async recordFinancialResult(id: number, body: { eventId: string; payrollId: number; financialOperationId: string; status: string; paidAmount?: number; executionDate?: string; financialMovementId?: string; rejectionReason?: string }, user: AuthenticatedUser) {
    const allowed = ['Administrador', ...financeRoles]
    if (!allowed.some(role => role === user.role || user.roles?.includes(role))) throw new ForbiddenException('Se requiere un rol de Finanzas')
    if (user.inactive && !hasAnyRole(user, ['Administrador'])) throw new ForbiddenException('Tu usuario está inactivo y no puede ejecutar acciones administrativas')
    if (Number(body.payrollId) !== id) throw new BadRequestException('El ID de liquidación no coincide con la ruta')
    const status = typeof body.status === 'string' ? body.status.toLowerCase() : ''
    if (status !== 'pendiente' && status !== 'autorizada' && status !== 'rechazada') throw new BadRequestException('Estado inválido: usa pendiente, autorizada o rechazada')
    const data = {
      eventId: text(body.eventId, 'ID del evento'),
      financialOperationId: text(body.financialOperationId, 'ID de operación financiera'),
      status: status as 'pendiente' | 'autorizada' | 'rechazada',
      paidAmount: body.paidAmount === undefined || body.paidAmount === null ? undefined : Number(body.paidAmount),
      executionDate: body.executionDate ? date(body.executionDate) : undefined,
      financialMovementId: body.financialMovementId ? text(body.financialMovementId, 'ID de movimiento financiero') : undefined,
      rejectionReason: body.rejectionReason ? text(body.rejectionReason, 'Motivo de rechazo', 255) : undefined,
    }
    if (data.paidAmount !== undefined && (!Number.isFinite(data.paidAmount) || data.paidAmount <= 0 || data.paidAmount >= 1e8)) throw new BadRequestException('El monto del egreso debe ser mayor que cero y menor que 100.000.000')
    if (status === 'autorizada' && data.paidAmount === undefined) throw new BadRequestException('Indica el monto del egreso para un pago autorizado')
    if (status === 'rechazada' && !data.rejectionReason) throw new BadRequestException('Indica el motivo de rechazo')
    if (status !== 'rechazada' && data.rejectionReason) throw new BadRequestException('El motivo de rechazo solo aplica a pagos rechazados')
    if (status !== 'autorizada' && (data.executionDate || data.financialMovementId)) throw new BadRequestException('La fecha de ejecución y el movimiento solo aplican a pagos autorizados')
    const result = await this.repository.recordFinancialResult(id, data, user.source === 'db' ? user.employeeId : null)
    if (!result.duplicate) this.addLog(user, 'Registró resultado financiero', `Liquidación #${id}: ${status} (evento ${data.eventId})`)
    return result
  }

  async decideRequest(id: number, decision: 'Aprobada' | 'Rechazada', user: AuthenticatedUser, reason?: string) {
    await this.requireStaff(user)
    if (decision !== 'Aprobada' && decision !== 'Rechazada') {
      throw new BadRequestException('La decisión debe ser Aprobada o Rechazada')
    }
    // Un analista no puede resolver sus propias solicitudes; las jefaturas mantienen el comportamiento actual.
    const blockedEmployeeId = hasAnyRole(user, managerRoles) ? null : user.employeeId
    if (user.source === 'db') {
      const request = await this.repository.decideRequest(id, decision === 'Aprobada' ? 'aprobada' : 'rechazada', user.employeeId, reason, blockedEmployeeId)
      this.addLog(user, `${decision} solicitud`, `Solicitud ${request.type} #${id}`)
      return request
    }
    const request = this.requests.find((item) => item.id === id)
    if (!request) throw new NotFoundException('No se encontró la solicitud')
    if (request.employeeId === blockedEmployeeId) throw new ForbiddenException('No puedes resolver tus propias solicitudes')
    if (request.status !== 'Pendiente') throw new BadRequestException('La solicitud ya fue resuelta')
    request.status = decision
    this.addLog(user, `${decision} solicitud`, `Solicitud ${request.type} #${id}${reason ? `: ${reason}` : ''}`)
    return request
  }

  async getTerminations(user: AuthenticatedUser): Promise<TerminationProcess[]> {
    await this.requireManager(user)
    return this.repository.terminations()
  }

  async createTermination(body: { employeeId:number; contractId?:number; reason:string; effectiveDate:string; notes?:string }, user: AuthenticatedUser) {
    await this.requireManager(user)
    const employeeId = Number(body.employeeId)
    if (!Number.isInteger(employeeId) || employeeId < 1) throw new BadRequestException('Selecciona un empleado válido')
    const reason = text(body.reason, 'Motivo', 120)
    const effectiveDate = date(body.effectiveDate)
    const notes = body.notes ? text(body.notes, 'Observaciones', 1000) : undefined
    const contractId = body.contractId === undefined || body.contractId === null ? undefined : Number(body.contractId)
    if (contractId !== undefined && (!Number.isInteger(contractId) || contractId < 1)) throw new BadRequestException('Contrato inválido')
    const id = await this.repository.createTermination({ employeeId, contractId, reason, effectiveDate, notes }, user.source === 'db' ? user.employeeId : null)
    this.addLog(user, 'Registró desvinculación', `Proceso #${id}, empleado #${employeeId}`)
    return (await this.repository.terminations()).find(item => item.id === id)
  }

  async renewContract(id: number, user: AuthenticatedUser) {
    await this.requireManager(user)
    if (await this.repository.hasContract(id)) {
      const stored = await this.repository.renewContract(id,user.source === 'db' ? user.employeeId : null)
      if (!stored) throw new BadRequestException('Solo se pueden renovar contratos vigentes')
      this.addLog(user, 'Renovó contrato', `Contrato #${id} renovado`)
      return stored
    }
    const contract = this.findContract(id)
    if (contract.status !== 'Vigente') throw new BadRequestException('Solo se pueden renovar contratos vigentes')
    const previousEnd = new Date(`${contract.endDate}T00:00:00`)
    const nextStart = previousEnd < today ? today : previousEnd
    const nextEnd = new Date(nextStart)
    nextEnd.setFullYear(nextEnd.getFullYear() + 1)
    contract.startDate = nextStart.toISOString().slice(0, 10)
    contract.endDate = nextEnd.toISOString().slice(0, 10)
    this.addLog(user, 'Renovó contrato', `Contrato #${id} renovado hasta ${contract.endDate}`)
    return contract
  }

  async terminateContract(id: number, user: AuthenticatedUser) {
    await this.requireManager(user)
    if (await this.repository.hasContract(id)) {
      const stored = await this.repository.terminateContract(id,user.source === 'db' ? user.employeeId : null)
      if (!stored) throw new BadRequestException('El contrato no se puede finalizar antes de su fecha de inicio')
      this.addLog(user, 'Terminó contrato anticipadamente', `Contrato #${id}`)
      return stored
    }
    const contract = this.findContract(id)
    if (contract.status !== 'Vigente') throw new BadRequestException('El contrato ya está finalizado')
    contract.status = 'Terminado anticipadamente'
    contract.endDate = asDate(0)
    this.addLog(user, 'Terminó contrato anticipadamente', `Contrato #${id}`)
    return contract
  }

  private findContract(id: number) {
    const contract = this.contracts.find((item) => item.id === id)
    if (!contract) throw new NotFoundException('No se encontró el contrato')
    return contract
  }

  private finalizeExpiredContracts() {
    const currentDate = santiagoDate()
    for (const contract of this.contracts) {
      if (contract.status === 'Vigente' && contract.type !== 'Indefinido' && contract.endDate && contract.endDate < currentDate) {
        contract.status = 'Terminado'
      }
    }
  }

  // KPIs tácticos y estratégicos: incluyen costo de nómina, por eso solo para jefaturas.
  async getKpis(user: AuthenticatedUser) {
    await this.requireManager(user)
    return this.repository.kpis()
  }

  async requireManager(user: AuthenticatedUser) {
    if (!hasAnyRole(user, managerRoles)) throw new ForbiddenException('Se requiere rol Administrador o Jefe RRHH')
    if (user.inactive && !hasAnyRole(user, ['Administrador'])) throw new ForbiddenException('Tu usuario está inactivo y solo puede acceder a sus gestiones personales')
    await this.requireProfile(user)
  }

  async requireStaff(user: AuthenticatedUser) {
    if (!hasAnyRole(user, staffRoles)) throw new ForbiddenException('Se requiere un rol de RRHH (Administrador, Jefe RRHH o Analista RRHH)')
    if (user.inactive && !hasAnyRole(user, ['Administrador'])) throw new ForbiddenException('Tu usuario está inactivo y solo puede acceder a sus gestiones personales')
    await this.requireProfile(user)
  }

  async requireProfile(user: AuthenticatedUser) {
    // La cuenta Administrador puede gestionar RRHH aunque su propio perfil esté incompleto.
    if (hasAnyRole(user, managerRoles)) return
    const employee = user.source === 'db' ? await this.repository.employee(user.employeeId) : this.employees.find(item => item.id === user.employeeId)
    if (!employee?.profileComplete) throw new ForbiddenException('Completa tu perfil antes de continuar')
  }

  availableDays(id: number) {
    const employee = this.employees.find(item => item.id === id)
    return (employee?.vacationDays ?? 0) - this.requests.filter(item => item.employeeId === id && item.type === 'Vacaciones' && item.status !== 'Rechazada').reduce((sum, item) => sum + item.days, 0)
  }

  async createVacation(body: { employeeId: number; startDate: string; endDate: string }, user: AuthenticatedUser) {
    await this.requireProfile(user)
    if (body.employeeId !== user.employeeId) await this.requireManager(user)
    const days = businessDays(body.startDate, body.endDate)
    if (body.startDate < new Date().toISOString().slice(0, 10)) throw new BadRequestException('La fecha de inicio no puede estar en el pasado')
    if (!days) throw new BadRequestException('El rango debe tener días hábiles y no superar el saldo disponible')
    if (user.source === 'db') {
      const request = await this.repository.createVacation(body.employeeId, body.startDate, body.endDate, days)
      this.addLog(user, 'Solicitó vacaciones', `Solicitud #${request.id}, empleado #${body.employeeId}, ${days} días hábiles`)
      return request
    }
    const employee = this.employees.find(item => item.id === body.employeeId)
    if (!employee) throw new NotFoundException('Empleado no encontrado')
    if (days > this.availableDays(employee.id)) throw new BadRequestException('El rango debe tener días hábiles y no superar el saldo disponible')
    if (this.requests.some(item => item.employeeId === employee.id && item.status !== 'Rechazada' && item.startDate <= body.endDate && item.endDate >= body.startDate)) throw new BadRequestException('Existe una solicitud que se superpone con estas fechas')
    const request: AbsenceRequest = { id: Math.max(0, ...this.requests.map(item => item.id)) + 1, employeeId: employee.id, type: 'Vacaciones', startDate: body.startDate, endDate: body.endDate, days, reason: 'Solicitud de vacaciones', status: 'Pendiente' }
    this.requests.push(request)
    this.addLog(user, 'Solicitó vacaciones', `Solicitud #${request.id}, empleado #${employee.id}, ${days} días hábiles`)
    return request
  }

  async getAbsenceTypes() { return this.repository.absenceTypes() }

  async createAbsence(body:{type:string;startDate:string;endDate:string;reason:string}, user:AuthenticatedUser) {
    await this.requireProfile(user)
    if (body.type === 'Vacaciones') throw new BadRequestException('Las vacaciones se solicitan desde la sección Mis vacaciones')
    const startDate=date(body.startDate), endDate=date(body.endDate)
    if (endDate < startDate) throw new BadRequestException('La fecha final debe ser posterior al inicio')
    const days=businessDays(startDate,endDate)
    if (days < 1) throw new BadRequestException('El rango debe incluir al menos un día hábil')
    const reason=text(body.reason,'Motivo',255)
    const result=await this.repository.createAbsence(user.employeeId,text(body.type,'Tipo',100),startDate,endDate,days,reason)
    this.addLog(user,'Solicitó ausencia',`Solicitud #${result.id}: ${result.type}`)
    return result
  }

  // El correo lo registra RRHH al crear la cuenta (es el identificador de login), por eso no se pide aquí.
  async completeProfile(body: { phone: string; address: string; birthDate: string }, user: AuthenticatedUser) {
    const phone = text(body.phone, 'Teléfono', 30)
    const address = text(body.address, 'Dirección', 255)
    const birthDate = date(body.birthDate)
    if (birthDate >= new Date().toISOString().slice(0, 10)) throw new BadRequestException('Fecha de nacimiento inválida')
    if (user.source === 'db') {
      await this.repository.completeProfile(user.employeeId, { phone, address, birthDate })
    } else {
      const employee = this.employees.find(item => item.id === user.employeeId)
      if (!employee) throw new NotFoundException('Empleado no encontrado')
      Object.assign(employee, { phone, address, birthDate, profileComplete: true })
    }
    this.addLog(user, 'Completó perfil', `Empleado #${user.employeeId}`)
    return { employeeId: user.employeeId, profileComplete: true }
  }

  addLog(user: AuthenticatedUser, action: string, details: string) {
    this.logs.unshift({
      id: this.nextLogId++,
      userId: user.id,
      username: user.username,
      employeeId: user.employeeId,
      action,
      details,
      occurredAt: new Date().toISOString(),
    })
  }
}
