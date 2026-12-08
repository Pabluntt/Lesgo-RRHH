import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import { PoolClient } from 'pg'
import { DatabaseService } from '../db/database.service'
import { AbsenceRequest, Applicant, ApplicantInterview, Employee, EmploymentContract, ManagedUser, ModuleUser, Payroll, PayrollRequest } from './hr.types'
import { initialVacationDays } from './validation'

const VACATION_TYPE = 'Vacaciones'
// Estados que no consumen saldo ni bloquean fechas.
const RELEASED_STATES = ['rechazada', 'cancelada']

const statusLabels: Record<string, AbsenceRequest['status']> = {
  pendiente: 'Pendiente', aprobada: 'Aprobada', rechazada: 'Rechazada', cancelada: 'Cancelada', en_curso: 'En curso', finalizada: 'Finalizada',
}

interface EmployeeRow { id_empleado: number; rut: string; nombre: string; apellido: string; email: string | null; telefono: string | null; direccion: string | null; fecha_nacimiento: string | null; rol: string | null; usados: number; has_user?: boolean }
interface RequestRow { id_solicitud: number; id_empleado: number; tipo: string; fecha_inicio: string; fecha_fin: string; dias_solicitados: number; motivo: string | null; estado: string }
interface ApplicantRow { id_postulante: number; nombre: string; apellido: string; email: string; telefono: string | null; cargo_postulado: string; fecha_postulacion: string; estado: Applicant['status']; observaciones: string | null }
interface PayrollRequestRow { id_liquidacion: number; id_empleado: number; id_contrato: number; periodo: string; monto_liquido: string; fecha_programada_pago: string; estado_aprobacion: string }
interface PayrollRow extends PayrollRequestRow { id_operacion_financiera: string | null; estado_autorizacion_financiera: string | null; monto_pagado: string | null; fecha_ejecucion_pago: string | null; id_movimiento_financiero: string | null; motivo_rechazo: string | null }
interface InterviewRow { id_entrevista: number; id_postulante: number; id_entrevistador: number | null; fecha_hora: string; tipo: ApplicantInterview['type']; entrevistador: string; modalidad: ApplicantInterview['modality']; observaciones: string | null; estado: ApplicantInterview['status'] }

// Acceso a las tablas rrhh.* para usuarios, perfiles y solicitudes de vacaciones.
@Injectable()
export class HrRepository {
  constructor(private readonly db: DatabaseService) {}

  async roles() {
    return (await this.db.query<{ nombre: string }>('SELECT nombre FROM rrhh.rol ORDER BY id_rol')).map(row => row.nombre)
  }

  async moduleUsers(moduleRoles: string[], role?: string): Promise<ModuleUser[]> {
    return this.db.query<ModuleUser>(
      `SELECT e.id_empleado AS "employeeId", concat(e.nombre, ' ', e.apellido) AS name,
         array_agg(DISTINCT r.nombre ORDER BY r.nombre) AS roles
       FROM rrhh.usuario u
       JOIN rrhh.empleado e USING (id_empleado)
       JOIN rrhh.empleado_rol er USING (id_empleado)
       JOIN rrhh.rol r USING (id_rol)
       WHERE e.estado = 'activo' AND u.estado = 'activo'
         AND r.nombre = ANY($1::text[])
         AND ($2::text IS NULL OR r.nombre = $2)
       GROUP BY e.id_empleado, e.nombre, e.apellido
       ORDER BY e.apellido, e.nombre`, [moduleRoles, role ?? null])
  }

  async checkEmployeeCapability(employeeId: number, requiredRole: string) {
    const [row] = await this.db.query<{ employee_status: string; account_status: string | null; has_account: boolean; has_role: boolean }>(
      `SELECT e.estado AS employee_status, u.estado AS account_status,
         (u.id_empleado IS NOT NULL) AS has_account,
         EXISTS (
           SELECT 1 FROM rrhh.empleado_rol er JOIN rrhh.rol r USING (id_rol)
           WHERE er.id_empleado = e.id_empleado AND r.nombre = $2
         ) AS has_role
       FROM rrhh.empleado e
       LEFT JOIN rrhh.usuario u USING (id_empleado)
       WHERE e.id_empleado = $1`, [employeeId, requiredRole])
    if (!row) return { employeeId, requiredRole, allowed: false, reason: 'EMPLOYEE_NOT_FOUND' as const }
    if (row.employee_status !== 'activo') return { employeeId, requiredRole, allowed: false, reason: 'EMPLOYEE_INACTIVE' as const }
    if (!row.has_account) return { employeeId, requiredRole, allowed: false, reason: 'NO_USER_ACCOUNT' as const }
    if (row.account_status !== 'activo') return { employeeId, requiredRole, allowed: false, reason: 'USER_INACTIVE' as const }
    if (!row.has_role) return { employeeId, requiredRole, allowed: false, reason: 'ROLE_NOT_ASSIGNED' as const }
    return { employeeId, requiredRole, allowed: true, reason: 'ELIGIBLE' as const }
  }

  async managedUsers(): Promise<ManagedUser[]> {
    const rows = await this.db.query<{ id: number; name: string; email: string | null; role: string | null; status: ManagedUser['status']; lastLogin: string | null }>(
      `SELECT u.id_empleado AS id, concat(e.nombre, ' ', e.apellido) AS name, e.email,
         ${roleSubquery} AS role, u.estado AS status, u.ultimo_login AS "lastLogin"
       FROM rrhh.usuario u JOIN rrhh.empleado e USING (id_empleado)
       ORDER BY e.apellido, e.nombre`)
    return rows.map(row => ({ id: row.id, name: row.name, email: row.email ?? '', role: row.role ?? 'Sin rol', status: row.status, lastLogin: row.lastLogin ?? undefined }))
  }

  async updateManagedUser(employeeId: number, data: { role?: string; status?: ManagedUser['status']; passwordHash?: string }, actorId: number | null) {
    return this.db.transaction(async client => {
      const [user] = (await client.query<{ id_empleado: number }>(
        'SELECT id_empleado FROM rrhh.usuario WHERE id_empleado = $1 FOR UPDATE', [employeeId])).rows
      if (!user) throw new NotFoundException('Usuario no encontrado')
      if (data.role !== undefined) {
        const [role] = (await client.query<{ id_rol: number }>('SELECT id_rol FROM rrhh.rol WHERE nombre = $1', [data.role])).rows
        if (!role) throw new BadRequestException('Rol inválido')
        await client.query('DELETE FROM rrhh.empleado_rol WHERE id_empleado = $1', [employeeId])
        await client.query('INSERT INTO rrhh.empleado_rol (id_empleado, id_rol) VALUES ($1, $2)', [employeeId, role.id_rol])
      }
      const assignments: string[] = []
      const values: unknown[] = []
      if (data.status !== undefined) { values.push(data.status); assignments.push(`estado = $${values.length}`) }
      if (data.passwordHash !== undefined) { values.push(data.passwordHash); assignments.push(`password_hash = $${values.length}`) }
      if (data.status === 'activo') assignments.push('intentos_fallidos = 0')
      if (assignments.length) {
        values.push(employeeId)
        await client.query(`UPDATE rrhh.usuario SET ${assignments.join(', ')} WHERE id_empleado = $${values.length}`, values)
      }
      await audit(client, actorId, 'UPDATE', 'usuario', employeeId, {
        id_empleado: employeeId,
        ...(data.role !== undefined ? { rol: data.role } : {}),
        ...(data.status !== undefined ? { estado: data.status } : {}),
        ...(data.passwordHash !== undefined ? { clave_actualizada: true } : {}),
      })
    })
  }

  async findLogin(email: string) {
    const [row] = await this.db.query<{ id_empleado: number; password_hash: string; estado: string; rol: string | null }>(
      `SELECT u.id_empleado, u.password_hash, u.estado, ${roleSubquery} AS rol
       FROM rrhh.usuario u JOIN rrhh.empleado e USING (id_empleado)
       WHERE lower(e.email) = $1`, [email])
    return row
  }

  async recordLogin(employeeId: number, success: boolean) {
    await this.db.query(success
      ? 'UPDATE rrhh.usuario SET ultimo_login = NOW(), intentos_fallidos = 0 WHERE id_empleado = $1'
      : 'UPDATE rrhh.usuario SET intentos_fallidos = intentos_fallidos + 1 WHERE id_empleado = $1', [employeeId])
  }

  async findAccount(employeeId: number) {
    const [row] = await this.db.query<{ email: string; estado: string; rol: string | null }>(
      `SELECT e.email, u.estado, ${roleSubquery} AS rol
       FROM rrhh.usuario u JOIN rrhh.empleado e USING (id_empleado)
       WHERE u.id_empleado = $1`, [employeeId])
    return row
  }

  async employee(id: number): Promise<Employee | undefined> {
    const [row] = await this.db.query<EmployeeRow>(
      `SELECT e.id_empleado, e.rut, e.nombre, e.apellido, e.email, e.telefono, e.direccion, e.fecha_nacimiento, ${roleSubquery} AS rol,
         (SELECT COALESCE(SUM(s.dias_solicitados), 0)::int FROM rrhh.solicitud_ausencia s JOIN rrhh.tipo_ausencia t USING (id_tipo_ausencia)
          WHERE s.id_empleado = e.id_empleado AND t.nombre = $2 AND s.estado <> ALL($3)) AS usados
       FROM rrhh.empleado e WHERE e.id_empleado = $1`, [id, VACATION_TYPE, RELEASED_STATES])
    if (!row) return undefined
    const approvedToday = (await this.requests(id)).some(item => item.status === 'Aprobada' && item.startDate <= today() && item.endDate >= today())
    return {
      id: row.id_empleado,
      rut: row.rut,
      name: `${row.nombre} ${row.apellido}`,
      surname: row.apellido,
      email: row.email ?? '',
      phone: row.telefono ?? undefined,
      address: row.direccion ?? undefined,
      birthDate: row.fecha_nacimiento ?? undefined,
      department: 'Por asignar',
      jobTitle: 'Por asignar',
      role: row.rol ?? 'Sin rol',
      status: approvedToday ? 'Ausente' : 'Presente',
      vacationDays: initialVacationDays - row.usados,
      // El esquema no tiene indicador de perfil: se considera completo cuando RRHH y el empleado llenaron estos datos.
      profileComplete: Boolean(row.email && row.telefono && row.direccion && row.fecha_nacimiento),
    }
  }

  async employees(): Promise<Employee[]> {
    const rows = await this.db.query<EmployeeRow>(
      `SELECT e.id_empleado, e.rut, e.nombre, e.apellido, e.email, e.telefono, e.direccion, e.fecha_nacimiento, ${roleSubquery} AS rol,
         EXISTS (SELECT 1 FROM rrhh.usuario u WHERE u.id_empleado = e.id_empleado) AS has_user,
         (SELECT COALESCE(SUM(s.dias_solicitados), 0)::int FROM rrhh.solicitud_ausencia s JOIN rrhh.tipo_ausencia t USING (id_tipo_ausencia)
          WHERE s.id_empleado = e.id_empleado AND t.nombre = $1 AND s.estado <> ALL($2)) AS usados
       FROM rrhh.empleado e ORDER BY e.apellido, e.nombre`, [VACATION_TYPE, RELEASED_STATES])
    return Promise.all(rows.map(async row => {
      const approvedToday = (await this.requests(row.id_empleado)).some(item => item.status === 'Aprobada' && item.startDate <= today() && item.endDate >= today())
      return {
        id: row.id_empleado, rut: row.rut, name: `${row.nombre} ${row.apellido}`, surname: row.apellido,
        email: row.email ?? '', phone: row.telefono ?? undefined, address: row.direccion ?? undefined,
        birthDate: row.fecha_nacimiento ?? undefined, department: 'Por asignar', jobTitle: 'Por asignar',
        role: row.rol ?? 'Sin rol', status: approvedToday ? 'Ausente' as const : 'Presente' as const,
        vacationDays: initialVacationDays - row.usados, profileComplete: Boolean(row.email && row.telefono && row.direccion && row.fecha_nacimiento),
        hasUser: row.has_user,
      }
    }))
  }

  async contracts(): Promise<EmploymentContract[]> {
    const rows = await this.db.query<{ id_contrato: number; id_empleado: number; fecha_inicio: string; fecha_fin: string | null; tipo_contrato: string; sueldo_base: string | number; estado: string }>(
      'SELECT id_contrato, id_empleado, fecha_inicio, fecha_fin, tipo_contrato, sueldo_base, estado FROM rrhh.contrato ORDER BY fecha_inicio DESC')
    return rows.map(row => ({ id: row.id_contrato, employeeId: row.id_empleado, startDate: row.fecha_inicio, endDate: row.fecha_fin ?? undefined, type: row.tipo_contrato, salary: Number(row.sueldo_base), status: row.estado === 'activo' ? 'Vigente' : 'Terminado' }))
  }

  async applicants(): Promise<Applicant[]> {
    const rows = await this.db.query<ApplicantRow>(
      `SELECT id_postulante, nombre, apellido, email, telefono, cargo_postulado, fecha_postulacion, estado, observaciones
       FROM rrhh.postulante ORDER BY fecha_postulacion DESC, apellido, nombre`)
    return Promise.all(rows.map(async row => ({
      id: row.id_postulante, name: row.nombre, surname: row.apellido, email: row.email,
      phone: row.telefono ?? undefined, position: row.cargo_postulado, appliedAt: row.fecha_postulacion,
      status: row.estado, notes: row.observaciones ?? undefined, interviews: await this.applicantInterviews(row.id_postulante),
    })))
  }

  async interviewers() {
    return this.db.query<{ id: number; name: string }>(
      `SELECT id_empleado AS id, concat(nombre, ' ', apellido) AS name
       FROM rrhh.empleado WHERE estado = 'activo' ORDER BY apellido, nombre`)
  }

  async applicantInterviews(applicantId: number): Promise<ApplicantInterview[]> {
    const rows = await this.db.query<InterviewRow>(
      `SELECT i.id_entrevista, i.id_postulante, i.id_entrevistador,
       to_char(i.fecha_hora AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS fecha_hora,
       i.tipo, COALESCE(concat(e.nombre, ' ', e.apellido), i.entrevistador_legacy, 'Sin asignar') AS entrevistador,
       i.modalidad, i.observaciones, i.estado
       FROM rrhh.entrevista i LEFT JOIN rrhh.empleado e ON e.id_empleado = i.id_entrevistador
       WHERE i.id_postulante = $1 ORDER BY i.fecha_hora`, [applicantId])
    return rows.map(toInterview)
  }

  async createApplicantInterview(applicantId: number, data: { scheduledAt: string; type: ApplicantInterview['type']; interviewerId: number; modality: ApplicantInterview['modality']; notes?: string }) {
    return this.db.transaction(async client => {
      const [applicant] = (await client.query<{ estado: string }>('SELECT estado FROM rrhh.postulante WHERE id_postulante = $1 FOR UPDATE', [applicantId])).rows
      if (!applicant) throw new NotFoundException('No se encontró al postulante')
      if (['Seleccionado', 'Rechazado'].includes(applicant.estado)) throw new BadRequestException('No se puede agendar una entrevista para un proceso cerrado')
      if (!(await client.query("SELECT 1 FROM rrhh.empleado WHERE id_empleado = $1 AND estado = 'activo'", [data.interviewerId])).rowCount) {
        throw new BadRequestException('Selecciona un empleado activo como entrevistador')
      }
      const [created] = (await client.query<{ id_entrevista: number }>(
        `INSERT INTO rrhh.entrevista (id_postulante, fecha_hora, tipo, id_entrevistador, modalidad, observaciones)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id_entrevista`,
        [applicantId, data.scheduledAt, data.type, data.interviewerId, data.modality, data.notes ?? null])).rows
      await client.query("UPDATE rrhh.postulante SET estado = 'Entrevista' WHERE id_postulante = $1", [applicantId])
      const [row] = (await client.query<InterviewRow>(
        `SELECT i.id_entrevista, i.id_postulante, i.id_entrevistador,
         to_char(i.fecha_hora AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS fecha_hora,
         i.tipo, COALESCE(concat(e.nombre, ' ', e.apellido), i.entrevistador_legacy, 'Sin asignar') AS entrevistador,
         i.modalidad, i.observaciones, i.estado
         FROM rrhh.entrevista i LEFT JOIN rrhh.empleado e ON e.id_empleado = i.id_entrevistador
         WHERE i.id_entrevista = $1`, [created.id_entrevista])).rows
      return toInterview(row)
    })
  }

  async hasContract(id: number) {
    return (await this.db.query('SELECT 1 FROM rrhh.contrato WHERE id_contrato = $1', [id])).length > 0
  }

  async renewContract(id: number): Promise<EmploymentContract | undefined> {
    const [row] = await this.db.query<{ id_contrato: number; id_empleado: number; fecha_inicio: string; fecha_fin: string | null; tipo_contrato: string; sueldo_base: string | number; estado: string }>(
      `UPDATE rrhh.contrato SET fecha_inicio = GREATEST(COALESCE(fecha_fin, CURRENT_DATE), CURRENT_DATE),
       fecha_fin = GREATEST(COALESCE(fecha_fin, CURRENT_DATE), CURRENT_DATE) + INTERVAL '1 year'
       WHERE id_contrato = $1 AND estado = 'activo' AND fecha_inicio <= CURRENT_DATE
       RETURNING id_contrato, id_empleado, fecha_inicio, fecha_fin, tipo_contrato, sueldo_base, estado`, [id])
    return row ? toContract(row) : undefined
  }

  async terminateContract(id: number): Promise<EmploymentContract | undefined> {
    const [row] = await this.db.query<{ id_contrato: number; id_empleado: number; fecha_inicio: string; fecha_fin: string | null; tipo_contrato: string; sueldo_base: string | number; estado: string }>(
      `UPDATE rrhh.contrato SET estado = 'finalizado', fecha_fin = CURRENT_DATE
       WHERE id_contrato = $1 AND estado = 'activo' AND fecha_inicio <= CURRENT_DATE
       RETURNING id_contrato, id_empleado, fecha_inicio, fecha_fin, tipo_contrato, sueldo_base, estado`, [id])
    return row ? toContract(row) : undefined
  }

  async requests(employeeId: number): Promise<AbsenceRequest[]> {
    const rows = await this.db.query<RequestRow>(
      `SELECT s.id_solicitud, s.id_empleado, t.nombre AS tipo, s.fecha_inicio, s.fecha_fin, s.dias_solicitados, s.motivo, s.estado
       FROM rrhh.solicitud_ausencia s JOIN rrhh.tipo_ausencia t USING (id_tipo_ausencia)
       WHERE s.id_empleado = $1 ORDER BY s.fecha_inicio DESC`, [employeeId])
    return rows.map(toRequest)
  }

  async createEmployee(data: { email: string; name: string; surname: string; rut: string; phone?: string; address?: string; birthDate?: string; hireDate: string }, actorId: number | null) {
    return this.db.transaction(async client => {
      if ((await client.query('SELECT 1 FROM rrhh.empleado WHERE rut = $1', [data.rut])).rowCount) throw new BadRequestException('Ya existe un empleado con ese RUT')
      if ((await client.query('SELECT 1 FROM rrhh.empleado WHERE lower(email) = $1', [data.email])).rowCount) throw new BadRequestException('Ya existe un empleado con ese correo')
      const [row] = (await client.query<{ id_empleado: number }>(
        `INSERT INTO rrhh.empleado (rut, nombre, apellido, email, telefono, direccion, fecha_nacimiento, fecha_ingreso)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id_empleado`,
        [data.rut, data.name, data.surname, data.email, data.phone ?? null, data.address ?? null, data.birthDate ?? null, data.hireDate])).rows
      await audit(client, actorId, 'CREATE', 'empleado', row.id_empleado, { id_empleado: row.id_empleado, ...data })
      return row.id_empleado
    })
  }

  async createUser(data: { employeeId: number; passwordHash: string; role: string }, actorId: number | null) {
    return this.db.transaction(async client => {
      const [role] = (await client.query<{ id_rol: number }>('SELECT id_rol FROM rrhh.rol WHERE nombre = $1', [data.role])).rows
      if (!role) throw new BadRequestException('Rol inválido')
      if (!(await client.query('SELECT 1 FROM rrhh.empleado WHERE id_empleado = $1', [data.employeeId])).rowCount) throw new NotFoundException('Empleado no encontrado')
      if ((await client.query('SELECT 1 FROM rrhh.usuario WHERE id_empleado = $1', [data.employeeId])).rowCount) throw new BadRequestException('Este empleado ya tiene un usuario')
      await client.query('INSERT INTO rrhh.empleado_rol (id_empleado, id_rol) VALUES ($1, $2) ON CONFLICT DO NOTHING', [data.employeeId, role.id_rol])
      await client.query('INSERT INTO rrhh.usuario (id_empleado, password_hash) VALUES ($1, $2)', [data.employeeId, data.passwordHash])
      await audit(client, actorId, 'CREATE', 'usuario', data.employeeId, { id_empleado: data.employeeId, rol: data.role })
      return data.employeeId
    })
  }

  async createEmployeeAndUser(data: { email: string; passwordHash: string; name: string; surname: string; rut: string; role: string }, actorId: number | null) {
    return this.db.transaction(async client => {
      const [role] = (await client.query<{ id_rol: number }>('SELECT id_rol FROM rrhh.rol WHERE nombre = $1', [data.role])).rows
      if (!role) throw new BadRequestException('Rol inválido')
      if ((await client.query('SELECT 1 FROM rrhh.empleado WHERE rut = $1', [data.rut])).rowCount) throw new BadRequestException('Ya existe un empleado con ese RUT')
      if ((await client.query('SELECT 1 FROM rrhh.empleado WHERE lower(email) = $1', [data.email])).rowCount) throw new BadRequestException('Ya existe un empleado con ese correo')
      const [employee] = (await client.query<{ id_empleado: number }>(
        `INSERT INTO rrhh.empleado (rut, nombre, apellido, email, fecha_ingreso) VALUES ($1, $2, $3, $4, CURRENT_DATE) RETURNING id_empleado`,
        [data.rut, data.name, data.surname, data.email])).rows
      await client.query('INSERT INTO rrhh.empleado_rol (id_empleado, id_rol) VALUES ($1, $2)', [employee.id_empleado, role.id_rol])
      await client.query('INSERT INTO rrhh.usuario (id_empleado, password_hash) VALUES ($1, $2)', [employee.id_empleado, data.passwordHash])
      await audit(client, actorId, 'CREATE', 'usuario', employee.id_empleado, { id_empleado: employee.id_empleado, rut: data.rut, nombre: data.name, apellido: data.surname, email: data.email, rol: data.role })
      return employee.id_empleado
    })
  }

  async createContract(data: { employeeId: number; startDate: string; endDate?: string; type: string; salary: number; schedule?: string; payPeriod?: string }, actorId: number | null) {
    return this.db.transaction(async client => {
      if (!(await client.query('SELECT 1 FROM rrhh.empleado WHERE id_empleado = $1', [data.employeeId])).rowCount) throw new NotFoundException('Empleado no encontrado')
      const [row] = (await client.query<{ id_contrato: number }>(
        `INSERT INTO rrhh.contrato (id_empleado, fecha_inicio, fecha_fin, tipo_contrato, sueldo_base, jornada, periodo_pago)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id_contrato`,
        [data.employeeId, data.startDate, data.endDate ?? null, data.type, data.salary, data.schedule ?? null, data.payPeriod ?? null])).rows
      await audit(client, actorId, 'CREATE', 'contrato', row.id_contrato, { id_contrato: row.id_contrato, ...data })
      return row.id_contrato
    })
  }

  // Solo los campos del Input acordado con Finanzas.
  async payrollRequests(status?: string): Promise<PayrollRequest[]> {
    const rows = await this.db.query<PayrollRequestRow>(
      `SELECT ${payrollRequestColumns} FROM rrhh.liquidacion
       WHERE $1::text IS NULL OR estado_aprobacion = $1
       ORDER BY periodo DESC, id_liquidacion DESC`, [status ?? null])
    return rows.map(toPayrollRequest)
  }

  async createPayroll(data: { employeeId: number; contractId: number; period: string; netAmount: number; scheduledPaymentDate: string }, actorId: number | null) {
    return this.db.transaction(async client => {
      const periodStart = `${data.period}-01`
      const [contract] = (await client.query<{ id_empleado: number; dentro_vigencia: boolean }>(
        `SELECT id_empleado,
           $2::date >= date_trunc('month', fecha_inicio)::date AND (fecha_fin IS NULL OR $2::date <= fecha_fin) AS dentro_vigencia
         FROM rrhh.contrato WHERE id_contrato = $1`, [data.contractId, periodStart])).rows
      if (!contract) throw new NotFoundException('Contrato no encontrado')
      if (contract.id_empleado !== data.employeeId) throw new BadRequestException('El contrato no pertenece al empleado indicado')
      if (!contract.dentro_vigencia) throw new BadRequestException('El período está fuera de la vigencia del contrato')
      let row: PayrollRow
      try {
        [row] = (await client.query<PayrollRow>(
          `INSERT INTO rrhh.liquidacion (id_empleado, id_contrato, periodo, monto_liquido, fecha_programada_pago)
           VALUES ($1, $2, $3, $4, $5) RETURNING ${payrollColumns}`,
          [data.employeeId, data.contractId, periodStart, data.netAmount, data.scheduledPaymentDate])).rows
      } catch (error) {
        if ((error as { code?: string }).code === '23505') throw new BadRequestException('Ya existe una liquidación para ese contrato y período')
        throw error
      }
      await audit(client, actorId, 'CREATE', 'liquidacion', row.id_liquidacion, row)
      return toPayroll(row)
    })
  }

  async decidePayroll(id: number, status: 'aprobada' | 'rechazada', actorId: number | null) {
    return this.db.transaction(async client => {
      const [row] = (await client.query<PayrollRow>(
        `UPDATE rrhh.liquidacion SET estado_aprobacion = $2
         WHERE id_liquidacion = $1 AND estado_aprobacion = 'pendiente' RETURNING ${payrollColumns}`, [id, status])).rows
      if (!row) {
        if (!(await client.query('SELECT 1 FROM rrhh.liquidacion WHERE id_liquidacion = $1', [id])).rowCount) throw new NotFoundException('Liquidación no encontrada')
        throw new BadRequestException('La liquidación ya fue resuelta')
      }
      await audit(client, actorId, 'UPDATE', 'liquidacion', id, { estado_aprobacion: status })
      return toPayroll(row)
    })
  }

  async completeProfile(employeeId: number, data: { phone: string; address: string; birthDate: string }) {
    await this.db.transaction(async client => {
      const result = await client.query('UPDATE rrhh.empleado SET telefono = $2, direccion = $3, fecha_nacimiento = $4 WHERE id_empleado = $1',
        [employeeId, data.phone, data.address, data.birthDate])
      if (!result.rowCount) throw new NotFoundException('Empleado no encontrado')
      await audit(client, employeeId, 'UPDATE', 'empleado', employeeId, { telefono: data.phone, direccion: data.address, fecha_nacimiento: data.birthDate })
    })
  }

  async createVacation(employeeId: number, startDate: string, endDate: string, days: number) {
    return this.db.transaction(async client => {
      // Bloquea al empleado para que dos solicitudes simultáneas no consuman el mismo saldo.
      if (!(await client.query('SELECT 1 FROM rrhh.empleado WHERE id_empleado = $1 FOR UPDATE', [employeeId])).rowCount) throw new NotFoundException('Empleado no encontrado')
      const [type] = (await client.query<{ id_tipo_ausencia: number }>('SELECT id_tipo_ausencia FROM rrhh.tipo_ausencia WHERE nombre = $1', [VACATION_TYPE])).rows
      if (!type) throw new BadRequestException('No existe el tipo de ausencia "Vacaciones" en la base de datos')
      const [{ usados }] = (await client.query<{ usados: number }>(
        `SELECT COALESCE(SUM(dias_solicitados), 0)::int AS usados FROM rrhh.solicitud_ausencia WHERE id_empleado = $1 AND id_tipo_ausencia = $2 AND estado <> ALL($3)`,
        [employeeId, type.id_tipo_ausencia, RELEASED_STATES])).rows
      if (days > initialVacationDays - usados) throw new BadRequestException('El rango debe tener días hábiles y no superar el saldo disponible')
      const overlap = await client.query(
        'SELECT 1 FROM rrhh.solicitud_ausencia WHERE id_empleado = $1 AND estado <> ALL($2) AND fecha_inicio <= $4 AND fecha_fin >= $3',
        [employeeId, RELEASED_STATES, startDate, endDate])
      if (overlap.rowCount) throw new BadRequestException('Existe una solicitud que se superpone con estas fechas')
      const [row] = (await client.query<RequestRow>(
        `INSERT INTO rrhh.solicitud_ausencia (id_empleado, id_tipo_ausencia, fecha_inicio, fecha_fin, dias_solicitados, motivo)
         VALUES ($1, $2, $3, $4, $5, 'Solicitud de vacaciones')
         RETURNING id_solicitud, id_empleado, $6::text AS tipo, fecha_inicio, fecha_fin, dias_solicitados, motivo, estado`,
        [employeeId, type.id_tipo_ausencia, startDate, endDate, days, VACATION_TYPE])).rows
      await audit(client, employeeId, 'CREATE', 'solicitud_ausencia', row.id_solicitud, { id_solicitud: row.id_solicitud, id_empleado: employeeId, fecha_inicio: startDate, fecha_fin: endDate, dias_solicitados: days, estado: row.estado })
      return toRequest(row)
    })
  }
}

// Rol principal del empleado (el esquema permite varios; la demo usa uno).
const roleSubquery = `(SELECT r.nombre FROM rrhh.empleado_rol er JOIN rrhh.rol r USING (id_rol) WHERE er.id_empleado = e.id_empleado ORDER BY r.id_rol LIMIT 1)`

const today = () => new Date().toISOString().slice(0, 10)

function toRequest(row: RequestRow): AbsenceRequest {
  return {
    id: row.id_solicitud,
    employeeId: row.id_empleado,
    type: row.tipo === 'Licencia Médica' ? 'Licencia médica' : row.tipo,
    startDate: row.fecha_inicio,
    endDate: row.fecha_fin,
    days: row.dias_solicitados,
    reason: row.motivo ?? '',
    status: statusLabels[row.estado] ?? 'Pendiente',
  }
}

function toContract(row: { id_contrato: number; id_empleado: number; fecha_inicio: string; fecha_fin: string | null; tipo_contrato: string; sueldo_base: string | number; estado: string }): EmploymentContract {
  return { id: row.id_contrato, employeeId: row.id_empleado, startDate: row.fecha_inicio, endDate: row.fecha_fin ?? undefined, type: row.tipo_contrato, salary: Number(row.sueldo_base), status: row.estado === 'activo' ? 'Vigente' : 'Terminado' }
}

const payrollRequestColumns = `id_liquidacion, id_empleado, id_contrato, to_char(periodo, 'YYYY-MM') AS periodo, monto_liquido, fecha_programada_pago, estado_aprobacion`
const payrollColumns = `${payrollRequestColumns},
  id_operacion_financiera, estado_autorizacion_financiera, monto_pagado, fecha_ejecucion_pago, id_movimiento_financiero, motivo_rechazo`

const payrollStatusLabels: Record<string, PayrollRequest['approvalStatus']> = { pendiente: 'Pendiente', aprobada: 'Aprobada', rechazada: 'Rechazada' }

function toPayrollRequest(row: PayrollRequestRow): PayrollRequest {
  return {
    id: row.id_liquidacion,
    employeeId: row.id_empleado,
    contractId: row.id_contrato,
    period: row.periodo,
    netAmount: Number(row.monto_liquido),
    scheduledPaymentDate: row.fecha_programada_pago,
    approvalStatus: payrollStatusLabels[row.estado_aprobacion] ?? 'Pendiente',
  }
}

function toPayroll(row: PayrollRow): Payroll {
  return {
    ...toPayrollRequest(row),
    financialOperationId: row.id_operacion_financiera ?? undefined,
    financialAuthorizationStatus: row.estado_autorizacion_financiera ?? undefined,
    paidAmount: row.monto_pagado === null ? undefined : Number(row.monto_pagado),
    paymentExecutionDate: row.fecha_ejecucion_pago ?? undefined,
    financialMovementId: row.id_movimiento_financiero ?? undefined,
    rejectionReason: row.motivo_rechazo ?? undefined,
  }
}

function toInterview(row: InterviewRow): ApplicantInterview {
  return { id: row.id_entrevista, applicantId: row.id_postulante, interviewerId: row.id_entrevistador ?? undefined, scheduledAt: row.fecha_hora, type: row.tipo, interviewer: row.entrevistador, modality: row.modalidad, notes: row.observaciones ?? undefined, status: row.estado }
}

function audit(client: PoolClient, actorId: number | null, action: string, entity: string, recordId: number, value: object) {
  return client.query('INSERT INTO rrhh.auditoria (id_empleado_actor, accion, entidad, id_registro, valor_nuevo) VALUES ($1, $2, $3, $4, $5)',
    [actorId, action, entity, String(recordId), value])
}
