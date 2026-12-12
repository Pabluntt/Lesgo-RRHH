import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { PoolClient } from 'pg'
import { DatabaseService } from '../db/database.service'
import { AbsenceRequest, Applicant, ApplicantInterview, AuditLog, Employee, EmploymentContract, JobCatalogItem, KpiDashboard, KpiValue, ManagedUser, ModuleAuditInput, ModuleUser, Payroll, PayrollRequest, TerminationProcess } from './hr.types'
import { initialVacationDays } from './validation'

const VACATION_TYPE = 'Vacaciones'
// Estados que no consumen saldo ni bloquean fechas.
const RELEASED_STATES = ['rechazada', 'cancelada']

const statusLabels: Record<string, AbsenceRequest['status']> = {
  pendiente: 'Pendiente', aprobada: 'Aprobada', rechazada: 'Rechazada', cancelada: 'Cancelada', en_curso: 'En curso', finalizada: 'Finalizada',
}

interface EmployeeRow { id_empleado: number; rut: string; nombre: string; apellido: string; email: string | null; telefono: string | null; direccion: string | null; fecha_nacimiento: string | null; rol: string | null; departamento: string | null; cargo: string | null; usados: number; has_user?: boolean; ausente_hoy?: boolean }
interface RequestRow { id_solicitud: number; id_empleado: number; tipo: string; fecha_inicio: string; fecha_fin: string; dias_solicitados: number; motivo: string | null; estado: string }
interface ApplicantRow { id_postulante: number; nombre: string; apellido: string; email: string; telefono: string | null; cargo_postulado: string; fecha_postulacion: string; estado: Applicant['status']; observaciones: string | null }
interface PayrollRequestRow { id_liquidacion: number; id_empleado: number; id_contrato: number; periodo: string; monto_liquido: string; fecha_programada_pago: string; estado_aprobacion: string; estado_autorizacion_financiera: string | null }
interface PayrollRow extends PayrollRequestRow { id_operacion_financiera: string | null; monto_pagado: string | null; fecha_ejecucion_pago: string | null; id_movimiento_financiero: string | null; motivo_rechazo: string | null }
interface InterviewRow { id_entrevista: number; id_postulante: number; id_entrevistador: number | null; fecha_hora: string; tipo: ApplicantInterview['type']; entrevistador: string; modalidad: ApplicantInterview['modality']; observaciones: string | null; estado: ApplicantInterview['status'] }
interface AuditRow { id_auditoria: number; id_empleado_actor: number | null; accion: string; entidad: string; id_registro: string | null; valor_nuevo: unknown; fecha_hora: string; actor: string | null }

// Acceso a las tablas rrhh.* para usuarios, perfiles y solicitudes de vacaciones.
@Injectable()
export class HrRepository {
  constructor(private readonly db: DatabaseService) {}

  async roles() {
    return (await this.db.query<{ nombre: string }>('SELECT nombre FROM rrhh.rol ORDER BY id_rol')).map(row => row.nombre)
  }

  async runDailyStatusChecks() {
    return this.db.transaction(async client => {
      const today = `(NOW() AT TIME ZONE 'America/Santiago')::date`
      const expiredContracts = (await client.query<{ id_contrato: number; id_empleado: number; fecha_fin: string }>(
        `UPDATE rrhh.contrato
         SET estado = 'finalizado'
         WHERE estado = 'activo' AND fecha_fin IS NOT NULL
           AND lower(tipo_contrato) <> 'indefinido' AND fecha_fin < ${today}
         RETURNING id_contrato, id_empleado, fecha_fin`,
      )).rows
      for (const contract of expiredContracts) {
        await audit(client, null, 'UPDATE', 'contrato', contract.id_contrato, {
          estado_anterior: 'activo', estado: 'finalizado', fecha_fin: contract.fecha_fin,
          motivo: 'Venció la fecha del contrato definido',
        })
      }

      const changedVacations = (await client.query<{ id_solicitud: number; id_empleado: number; estado: string }>(
        `UPDATE rrhh.solicitud_ausencia s
         SET estado = CASE WHEN s.fecha_fin < ${today} THEN 'finalizada' ELSE 'en_curso' END
         FROM rrhh.tipo_ausencia t
         WHERE t.id_tipo_ausencia = s.id_tipo_ausencia
           AND lower(t.nombre) = 'vacaciones'
           AND ((s.estado = 'aprobada' AND s.fecha_inicio <= ${today})
             OR (s.estado = 'en_curso' AND s.fecha_fin < ${today}))
         RETURNING s.id_solicitud, s.id_empleado, s.estado`,
      )).rows
      for (const vacation of changedVacations) {
        await audit(client, null, 'UPDATE', 'solicitud_ausencia', vacation.id_solicitud, {
          estado: vacation.estado, motivo: 'Actualización automática del ciclo de vacaciones',
        })
      }

      const inactiveEmployees = (await client.query<{ id_empleado: number }>(
        `UPDATE rrhh.empleado e
         SET estado = 'inactivo'
         WHERE e.estado = 'activo'
           AND (SELECT c.estado FROM rrhh.contrato c
                WHERE c.id_empleado = e.id_empleado
                ORDER BY c.fecha_inicio DESC, c.id_contrato DESC LIMIT 1) = 'finalizado'
         RETURNING e.id_empleado`,
      )).rows
      for (const employee of inactiveEmployees) {
        await audit(client, null, 'UPDATE', 'empleado', employee.id_empleado, {
          estado_anterior: 'activo', estado: 'inactivo', motivo: 'El último contrato está finalizado',
        })
      }

      const inactiveUsers = (await client.query<{ id_empleado: number }>(
        `UPDATE rrhh.usuario u
         SET estado = 'inactivo'
         FROM rrhh.empleado e
         WHERE e.id_empleado = u.id_empleado AND u.estado = 'activo'
           AND (e.estado = 'inactivo' OR EXISTS (
             SELECT 1
             FROM rrhh.solicitud_ausencia s
             JOIN rrhh.tipo_ausencia t USING (id_tipo_ausencia)
             WHERE s.id_empleado = e.id_empleado AND lower(t.nombre) = 'vacaciones'
               AND s.estado = 'en_curso' AND s.fecha_inicio <= ${today} AND s.fecha_fin >= ${today}
           ))
         RETURNING u.id_empleado`,
      )).rows
      for (const user of inactiveUsers) {
        await audit(client, null, 'UPDATE', 'usuario', user.id_empleado, {
          estado_anterior: 'activo', estado: 'inactivo',
          motivo: 'Empleado inactivo o con vacaciones en curso',
        })
      }

      return {
        contratosFinalizados: expiredContracts.length,
        vacacionesActualizadas: changedVacations.length,
        empleadosInactivados: inactiveEmployees.length,
        usuariosInactivados: inactiveUsers.length,
      }
    })
  }

  private async assertCurrentContract(client: PoolClient, employeeId: number) {
    const [contract] = (await client.query<{ estado: string; fecha_inicio: string; fecha_fin: string | null; today: string }>(
      `SELECT estado, fecha_inicio, fecha_fin, (NOW() AT TIME ZONE 'America/Santiago')::date AS today
       FROM rrhh.contrato
       WHERE id_empleado = $1
       ORDER BY fecha_inicio DESC, id_contrato DESC
       LIMIT 1`, [employeeId])).rows
    if (!contract || contract.estado !== 'activo' || contract.fecha_inicio > contract.today
      || (contract.fecha_fin !== null && contract.fecha_fin < contract.today)) {
      throw new BadRequestException('Este empleado no cuenta con un contrato vigente.')
    }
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
    const rows = await this.db.query<{ id: number; name: string; email: string | null; role: string | null; roles:string[]; status: ManagedUser['status']; employeeStatus: ManagedUser['employeeStatus']; lastLogin: string | null }>(
      `SELECT u.id_empleado AS id, concat(e.nombre, ' ', e.apellido) AS name, e.email, e.estado AS "employeeStatus",
         ${roleSubquery} AS role, COALESCE(array_agg(DISTINCT r.nombre) FILTER(WHERE r.nombre IS NOT NULL),'{}') AS roles, u.estado AS status, u.ultimo_login AS "lastLogin"
       FROM rrhh.usuario u JOIN rrhh.empleado e USING (id_empleado)
       LEFT JOIN rrhh.empleado_rol er ON er.id_empleado=e.id_empleado LEFT JOIN rrhh.rol r USING(id_rol)
       GROUP BY u.id_empleado,e.id_empleado,e.nombre,e.apellido,e.email,e.estado,u.estado,u.ultimo_login
       ORDER BY e.apellido, e.nombre`)
    return rows.map(row => ({ id: row.id, name: row.name, email: row.email ?? '', role: row.role ?? 'Sin rol', roles:row.roles, status: row.status, employeeStatus: row.employeeStatus, lastLogin: row.lastLogin ?? undefined }))
  }

  async updateManagedUser(employeeId: number, data: { role?: string; roles?:string[]; status?: ManagedUser['status']; employeeStatus?: ManagedUser['employeeStatus']; passwordHash?: string }, actorId: number | null) {
    return this.db.transaction(async client => {
      const [user] = (await client.query<{ id_empleado: number; employee_status: ManagedUser['employeeStatus']; account_status: ManagedUser['status'] }>(
        `SELECT u.id_empleado, e.estado AS employee_status, u.estado AS account_status
         FROM rrhh.usuario u JOIN rrhh.empleado e USING (id_empleado)
         WHERE u.id_empleado = $1 FOR UPDATE OF u, e`, [employeeId])).rows
      if (!user) throw new NotFoundException('Usuario no encontrado')
      const nextEmployeeStatus = data.employeeStatus ?? user.employee_status
      const activatingEmployee = data.employeeStatus === 'activo' && user.employee_status !== 'activo'
      const activatingAccount = data.status === 'activo' && user.account_status !== 'activo'
      if (activatingEmployee) await this.assertCurrentContract(client, employeeId)
      if (activatingAccount) {
        await this.assertCurrentContract(client, employeeId)
        if (nextEmployeeStatus !== 'activo') throw new BadRequestException('No se puede activar el usuario: el empleado está inactivo.')
        const [{ has_active_vacation }] = (await client.query<{ has_active_vacation: boolean }>(
          `SELECT EXISTS (
             SELECT 1 FROM rrhh.solicitud_ausencia s
             JOIN rrhh.tipo_ausencia t USING (id_tipo_ausencia)
             WHERE s.id_empleado = $1 AND lower(t.nombre) = 'vacaciones'
               AND s.estado IN ('aprobada', 'en_curso')
               AND s.fecha_inicio <= (NOW() AT TIME ZONE 'America/Santiago')::date
               AND s.fecha_fin >= (NOW() AT TIME ZONE 'America/Santiago')::date
           ) AS has_active_vacation`, [employeeId])).rows
        if (has_active_vacation) throw new BadRequestException('No se puede activar el usuario: el empleado tiene vacaciones activas.')
      }
      if (data.employeeStatus === 'inactivo' && data.status === 'activo' && user.account_status !== 'activo') {
        throw new BadRequestException('No se puede activar el usuario: el empleado está inactivo.')
      }
      if (data.employeeStatus !== undefined) {
        await client.query('UPDATE rrhh.empleado SET estado = $2 WHERE id_empleado = $1', [employeeId, data.employeeStatus])
        await audit(client, actorId, 'UPDATE', 'empleado', employeeId, {
          estado_anterior: user.employee_status, estado: data.employeeStatus,
        })
        if (data.employeeStatus === 'inactivo' && data.status !== 'inactivo') {
          const account = await client.query("UPDATE rrhh.usuario SET estado = 'inactivo' WHERE id_empleado = $1 AND estado = 'activo'", [employeeId])
          if (account.rowCount) await audit(client, actorId, 'UPDATE', 'usuario', employeeId, {
            estado_anterior: 'activo', estado: 'inactivo', motivo: 'Empleado inactivado desde RRHH',
          })
        }
      }
      if (data.role !== undefined) {
        const [role] = (await client.query<{ id_rol: number }>('SELECT id_rol FROM rrhh.rol WHERE nombre = $1', [data.role])).rows
        if (!role) throw new BadRequestException('Rol inválido')
        await client.query('DELETE FROM rrhh.empleado_rol WHERE id_empleado = $1', [employeeId])
        await client.query('INSERT INTO rrhh.empleado_rol (id_empleado, id_rol) VALUES ($1, $2)', [employeeId, role.id_rol])
      }
      if(data.roles!==undefined){
        await client.query('DELETE FROM rrhh.empleado_rol WHERE id_empleado=$1',[employeeId])
        for(const name of data.roles){
          const [role]=(await client.query<{id_rol:number}>('SELECT id_rol FROM rrhh.rol WHERE nombre=$1',[name])).rows
          if(!role) throw new BadRequestException(`Rol inválido: ${name}`)
          await client.query('INSERT INTO rrhh.empleado_rol(id_empleado,id_rol) VALUES($1,$2)',[employeeId,role.id_rol])
        }
      }
      const assignments: string[] = []
      const values: unknown[] = []
      const accountStatus = data.employeeStatus === 'inactivo' ? 'inactivo' : data.status
      if (accountStatus !== undefined) { values.push(accountStatus); assignments.push(`estado = $${values.length}`) }
      if (data.passwordHash !== undefined) { values.push(data.passwordHash); assignments.push(`password_hash = $${values.length}`) }
      if (accountStatus === 'activo') assignments.push('intentos_fallidos = 0')
      if (assignments.length) {
        values.push(employeeId)
        await client.query(`UPDATE rrhh.usuario SET ${assignments.join(', ')} WHERE id_empleado = $${values.length}`, values)
      }
      await audit(client, actorId, 'UPDATE', 'usuario', employeeId, {
        id_empleado: employeeId,
        ...(data.role !== undefined ? { rol: data.role } : {}),
        ...(data.roles !== undefined ? { roles: data.roles } : {}),
        ...(accountStatus !== undefined ? { estado: accountStatus } : {}),
        ...(data.employeeStatus !== undefined ? { estado_empleado: data.employeeStatus } : {}),
        ...(data.passwordHash !== undefined ? { clave_actualizada: true } : {}),
      })
    })
  }

  async findLogin(email: string) {
    const [row] = await this.db.query<{ id_empleado: number; password_hash: string; estado: string; employee_status: string; rol: string | null; roles:string[] }>(
      `SELECT u.id_empleado, u.password_hash, u.estado, e.estado AS employee_status, ${roleSubquery} AS rol,
       COALESCE(array_agg(DISTINCT r.nombre) FILTER(WHERE r.nombre IS NOT NULL),'{}') AS roles
       FROM rrhh.usuario u JOIN rrhh.empleado e USING (id_empleado) LEFT JOIN rrhh.empleado_rol er ON er.id_empleado=e.id_empleado LEFT JOIN rrhh.rol r USING(id_rol)
       WHERE lower(e.email) = $1 GROUP BY u.id_empleado,e.id_empleado,u.password_hash,u.estado`, [email])
    return row
  }

  async recordLogin(employeeId: number, success: boolean) {
    await this.db.query(success
      ? 'UPDATE rrhh.usuario SET ultimo_login = NOW(), intentos_fallidos = 0 WHERE id_empleado = $1'
      : 'UPDATE rrhh.usuario SET intentos_fallidos = intentos_fallidos + 1 WHERE id_empleado = $1', [employeeId])
  }

  async findAccount(employeeId: number) {
    const [row] = await this.db.query<{ email: string; estado: string; employee_status: string; rol: string | null; roles:string[] }>(
      `SELECT e.email, u.estado, e.estado AS employee_status, ${roleSubquery} AS rol, COALESCE(array_agg(DISTINCT r.nombre) FILTER(WHERE r.nombre IS NOT NULL),'{}') AS roles
       FROM rrhh.usuario u JOIN rrhh.empleado e USING (id_empleado) LEFT JOIN rrhh.empleado_rol er ON er.id_empleado=e.id_empleado LEFT JOIN rrhh.rol r USING(id_rol)
       WHERE u.id_empleado = $1 GROUP BY u.id_empleado,e.id_empleado,e.email,u.estado`, [employeeId])
    return row
  }

  async employee(id: number): Promise<Employee | undefined> {
    const [row] = await this.db.query<EmployeeRow>(
      `SELECT e.id_empleado, e.rut, e.nombre, e.apellido, e.email, e.telefono, e.direccion, e.fecha_nacimiento, ${roleSubquery} AS rol,
         (SELECT d.nombre FROM rrhh.contrato c JOIN rrhh.contrato_cargo cc USING(id_contrato) JOIN rrhh.cargo ca USING(id_cargo) JOIN rrhh.departamento d USING(id_departamento) WHERE c.id_empleado=e.id_empleado ORDER BY c.fecha_inicio DESC LIMIT 1) AS departamento,
         (SELECT ca.nombre FROM rrhh.contrato c JOIN rrhh.contrato_cargo cc USING(id_contrato) JOIN rrhh.cargo ca USING(id_cargo) WHERE c.id_empleado=e.id_empleado ORDER BY c.fecha_inicio DESC LIMIT 1) AS cargo,
         (SELECT COALESCE(SUM(s.dias_solicitados), 0)::int FROM rrhh.solicitud_ausencia s JOIN rrhh.tipo_ausencia t USING (id_tipo_ausencia)
          WHERE s.id_empleado = e.id_empleado AND t.nombre = $2 AND s.estado <> ALL($3)) AS usados
       FROM rrhh.empleado e WHERE e.id_empleado = $1`, [id, VACATION_TYPE, RELEASED_STATES])
    if (!row) return undefined
    const currentDate = today()
    const approvedToday = (await this.requests(id)).some(item =>
      (item.status === 'Aprobada' || item.status === 'En curso') && item.startDate <= currentDate && item.endDate >= currentDate,
    )
    return {
      id: row.id_empleado,
      rut: row.rut,
      name: `${row.nombre} ${row.apellido}`,
      surname: row.apellido,
      email: row.email ?? '',
      phone: row.telefono ?? undefined,
      address: row.direccion ?? undefined,
      birthDate: row.fecha_nacimiento ?? undefined,
      department: row.departamento ?? 'Por asignar',
      jobTitle: row.cargo ?? 'Por asignar',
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
         (SELECT d.nombre FROM rrhh.contrato c JOIN rrhh.contrato_cargo cc USING(id_contrato) JOIN rrhh.cargo ca USING(id_cargo) JOIN rrhh.departamento d USING(id_departamento) WHERE c.id_empleado=e.id_empleado ORDER BY c.fecha_inicio DESC LIMIT 1) AS departamento,
         (SELECT ca.nombre FROM rrhh.contrato c JOIN rrhh.contrato_cargo cc USING(id_contrato) JOIN rrhh.cargo ca USING(id_cargo) WHERE c.id_empleado=e.id_empleado ORDER BY c.fecha_inicio DESC LIMIT 1) AS cargo,
         EXISTS (SELECT 1 FROM rrhh.usuario u WHERE u.id_empleado = e.id_empleado) AS has_user,
         (SELECT COALESCE(SUM(s.dias_solicitados), 0)::int FROM rrhh.solicitud_ausencia s JOIN rrhh.tipo_ausencia t USING (id_tipo_ausencia)
          WHERE s.id_empleado = e.id_empleado AND t.nombre = $1 AND s.estado <> ALL($2)) AS usados,
         -- Ausente hoy: solicitud aprobada o en curso que cubre la fecha actual (una sola consulta, sin N+1).
         EXISTS (SELECT 1 FROM rrhh.solicitud_ausencia s WHERE s.id_empleado = e.id_empleado
                 AND s.estado IN ('aprobada', 'en_curso') AND s.fecha_inicio <= $3::date AND s.fecha_fin >= $3::date) AS ausente_hoy
       FROM rrhh.empleado e ORDER BY e.apellido, e.nombre`, [VACATION_TYPE, RELEASED_STATES, today()])
    return rows.map(row => {
      const approvedToday = Boolean(row.ausente_hoy)
      return {
        id: row.id_empleado, rut: row.rut, name: `${row.nombre} ${row.apellido}`, surname: row.apellido,
        email: row.email ?? '', phone: row.telefono ?? undefined, address: row.direccion ?? undefined,
        birthDate: row.fecha_nacimiento ?? undefined, department: row.departamento ?? 'Por asignar', jobTitle: row.cargo ?? 'Por asignar',
        role: row.rol ?? 'Sin rol', status: approvedToday ? 'Ausente' as const : 'Presente' as const,
        vacationDays: initialVacationDays - row.usados, profileComplete: Boolean(row.email && row.telefono && row.direccion && row.fecha_nacimiento),
        hasUser: row.has_user,
      }
    })
  }

  async contracts(): Promise<EmploymentContract[]> {
    const rows = await this.db.query<{ id_contrato: number; id_empleado: number; fecha_inicio: string; fecha_fin: string | null; tipo_contrato: string; sueldo_base: string | number; estado: string; module_codes: string[] }>(
      `SELECT c.id_contrato, c.id_empleado, c.fecha_inicio, c.fecha_fin, c.tipo_contrato, c.sueldo_base, c.estado,
         COALESCE(array_agg(DISTINCT CASE
           WHEN d.nombre ILIKE '%postventa%' THEN 'postventa'
           WHEN d.nombre ILIKE '%compra%' THEN 'compras'
           WHEN d.nombre ILIKE '%inventario%' THEN 'inventario'
           WHEN d.nombre ILIKE '%venta%' THEN 'ventas'
           WHEN d.nombre ILIKE '%crm%' THEN 'crm'
           WHEN d.nombre ILIKE '%humano%' THEN 'rrhh'
           WHEN d.nombre ILIKE '%log%' THEN 'logistica'
           WHEN d.nombre ILIKE '%finanz%' THEN 'finanzas'
           ELSE 'otros' END) FILTER (WHERE d.id_departamento IS NOT NULL), ARRAY[]::text[]) AS module_codes
       FROM rrhh.contrato c
       LEFT JOIN rrhh.contrato_cargo cc USING (id_contrato)
       LEFT JOIN rrhh.cargo ca USING (id_cargo)
       LEFT JOIN rrhh.departamento d USING (id_departamento)
       GROUP BY c.id_contrato
       ORDER BY c.fecha_inicio DESC`)
    return rows.map(row => ({ id: row.id_contrato, employeeId: row.id_empleado, startDate: row.fecha_inicio, endDate: row.fecha_fin ?? undefined, type: row.tipo_contrato, salary: Number(row.sueldo_base), moduleCodes: row.module_codes ?? [], status: row.estado === 'activo' ? 'Vigente' : 'Terminado' }))
  }

  async jobCatalog(module?:string):Promise<JobCatalogItem[]> {
    const rows=await this.db.query<{id_cargo:number;cargo:string;department_id:number;department:string;module_code:string}>(
      `SELECT c.id_cargo,c.nombre cargo,d.id_departamento department_id,d.nombre department,
       CASE WHEN d.nombre ILIKE '%postventa%' THEN 'postventa' WHEN d.nombre ILIKE '%compra%' THEN 'compras' WHEN d.nombre ILIKE '%inventario%' THEN 'inventario'
         WHEN d.nombre ILIKE '%venta%' THEN 'ventas' WHEN d.nombre ILIKE '%crm%' THEN 'crm'
         WHEN d.nombre ILIKE '%humano%' THEN 'rrhh' WHEN d.nombre ILIKE '%log%' THEN 'logistica'
         WHEN d.nombre ILIKE '%finanz%' THEN 'finanzas' ELSE 'otros' END module_code
       FROM rrhh.cargo c JOIN rrhh.departamento d USING(id_departamento)
       WHERE $1::text IS NULL OR CASE WHEN d.nombre ILIKE '%postventa%' THEN 'postventa' WHEN d.nombre ILIKE '%compra%' THEN 'compras' WHEN d.nombre ILIKE '%inventario%' THEN 'inventario'
         WHEN d.nombre ILIKE '%venta%' THEN 'ventas' WHEN d.nombre ILIKE '%crm%' THEN 'crm'
         WHEN d.nombre ILIKE '%humano%' THEN 'rrhh' WHEN d.nombre ILIKE '%log%' THEN 'logistica'
         WHEN d.nombre ILIKE '%finanz%' THEN 'finanzas' ELSE 'otros' END=$1
       ORDER BY d.nombre,c.nombre`,[module??null])
    return rows.map(row=>({id:row.id_cargo,name:row.cargo,departmentId:row.department_id,department:row.department,moduleCode:row.module_code}))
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

  async createApplicant(data: { name:string; surname:string; email:string; phone?:string; position:string; notes?:string }, actorId:number|null) {
    try {
      return await this.db.transaction(async client => {
        const [row] = (await client.query<{id_postulante:number}>(
          `INSERT INTO rrhh.postulante (nombre,apellido,email,telefono,cargo_postulado,observaciones)
           VALUES ($1,$2,$3,$4,$5,$6) RETURNING id_postulante`,
          [data.name,data.surname,data.email,data.phone ?? null,data.position,data.notes ?? null])).rows
        await audit(client,actorId,'CREATE','postulante',row.id_postulante,data)
        return row.id_postulante
      })
    } catch (error) {
      if ((error as {code?:string}).code === '23505') throw new ConflictException('Ya existe una postulación con ese correo para este cargo.')
      throw error
    }
  }

  async updateApplicantStatus(id:number, status:Applicant['status'], actorId:number|null) {
    return this.db.transaction(async client => {
      const [existing] = (await client.query<{ estado: Applicant['status'] }>(
        'SELECT estado FROM rrhh.postulante WHERE id_postulante = $1 FOR UPDATE', [id])).rows
      if (!existing) throw new NotFoundException('No se encontró al postulante')
      if (existing.estado === 'Contratado') throw new BadRequestException('El estado de un postulante contratado no se puede cambiar')
      const [row] = (await client.query<ApplicantRow>(
        `UPDATE rrhh.postulante SET estado=$2 WHERE id_postulante=$1
         RETURNING id_postulante,nombre,apellido,email,telefono,cargo_postulado,fecha_postulacion,estado,observaciones`, [id,status])).rows
      if (!row) throw new NotFoundException('No se encontró al postulante')
      await audit(client, actorId, 'UPDATE', 'postulante', id, { estado:status })
      return { id:row.id_postulante, name:row.nombre, surname:row.apellido, email:row.email, phone:row.telefono ?? undefined,
        position:row.cargo_postulado, appliedAt:row.fecha_postulacion, status:row.estado, notes:row.observaciones ?? undefined, interviews:await this.applicantInterviews(id) }
    })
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

  async createApplicantInterview(applicantId: number, data: { scheduledAt: string; type: ApplicantInterview['type']; interviewerId: number; modality: ApplicantInterview['modality']; notes?: string }, actorId:number|null) {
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
      await audit(client,actorId,'CREATE','entrevista',created.id_entrevista,{id_postulante:applicantId,...data})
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

  async renewContract(id: number,actorId:number|null): Promise<EmploymentContract | undefined> {
    return this.db.transaction(async client => {
    const [row] = (await client.query<{ id_contrato: number; id_empleado: number; fecha_inicio: string; fecha_fin: string | null; tipo_contrato: string; sueldo_base: string | number; estado: string }>(
      `UPDATE rrhh.contrato SET fecha_inicio = GREATEST(COALESCE(fecha_fin, CURRENT_DATE), CURRENT_DATE),
       fecha_fin = GREATEST(COALESCE(fecha_fin, CURRENT_DATE), CURRENT_DATE) + INTERVAL '1 year'
       WHERE id_contrato = $1 AND estado = 'activo' AND fecha_inicio <= CURRENT_DATE
       RETURNING id_contrato, id_empleado, fecha_inicio, fecha_fin, tipo_contrato, sueldo_base, estado`, [id])).rows
    if(row) await audit(client,actorId,'UPDATE','contrato',id,{fecha_inicio:row.fecha_inicio,fecha_fin:row.fecha_fin,estado:row.estado})
    return row ? toContract(row) : undefined
    })
  }

  async terminateContract(id: number,actorId:number|null): Promise<EmploymentContract | undefined> {
    return this.db.transaction(async client => {
    const [row] = (await client.query<{ id_contrato: number; id_empleado: number; fecha_inicio: string; fecha_fin: string | null; tipo_contrato: string; sueldo_base: string | number; estado: string }>(
      `UPDATE rrhh.contrato SET estado = 'finalizado', fecha_fin = CURRENT_DATE
       WHERE id_contrato = $1 AND estado = 'activo' AND fecha_inicio <= CURRENT_DATE
       RETURNING id_contrato, id_empleado, fecha_inicio, fecha_fin, tipo_contrato, sueldo_base, estado`, [id])).rows
    if(row) await audit(client,actorId,'UPDATE','contrato',id,{fecha_fin:row.fecha_fin,estado:row.estado})
    return row ? toContract(row) : undefined
    })
  }

  async requests(employeeId: number): Promise<AbsenceRequest[]> {
    const rows = await this.db.query<RequestRow>(
      `SELECT s.id_solicitud, s.id_empleado, t.nombre AS tipo, s.fecha_inicio, s.fecha_fin, s.dias_solicitados, s.motivo, s.estado
       FROM rrhh.solicitud_ausencia s JOIN rrhh.tipo_ausencia t USING (id_tipo_ausencia)
       WHERE s.id_empleado = $1 ORDER BY s.fecha_inicio DESC`, [employeeId])
    return rows.map(toRequest)
  }

  async allRequests(): Promise<AbsenceRequest[]> {
    const rows = await this.db.query<RequestRow>(
      `SELECT s.id_solicitud, s.id_empleado, t.nombre AS tipo, s.fecha_inicio, s.fecha_fin, s.dias_solicitados, s.motivo, s.estado
       FROM rrhh.solicitud_ausencia s JOIN rrhh.tipo_ausencia t USING (id_tipo_ausencia)
       ORDER BY s.fecha_solicitud DESC, s.id_solicitud DESC`)
    return rows.map(toRequest)
  }

  async decideRequest(id: number, status: 'aprobada' | 'rechazada', actorId: number | null, reason?: string, blockedEmployeeId: number | null = null) {
    return this.db.transaction(async client => {
      if (blockedEmployeeId !== null) {
        const [owner] = (await client.query<{ id_empleado: number }>('SELECT id_empleado FROM rrhh.solicitud_ausencia WHERE id_solicitud = $1 FOR UPDATE', [id])).rows
        if (!owner) throw new NotFoundException('No se encontró la solicitud')
        if (owner.id_empleado === blockedEmployeeId) throw new ForbiddenException('No puedes resolver tus propias solicitudes')
      }
      const [row] = (await client.query<RequestRow>(
        `UPDATE rrhh.solicitud_ausencia SET estado = $2::varchar(20), decision_aplicada_por = $3,
           fecha_decision = NOW(), motivo_rechazo = CASE WHEN $2::varchar(20) = 'rechazada' THEN $4 ELSE NULL END
         WHERE id_solicitud = $1 AND estado = 'pendiente'
         RETURNING id_solicitud, id_empleado, (SELECT nombre FROM rrhh.tipo_ausencia WHERE id_tipo_ausencia = solicitud_ausencia.id_tipo_ausencia) AS tipo,
           fecha_inicio, fecha_fin, dias_solicitados, motivo, estado`, [id, status, actorId, reason ?? null])).rows
      if (!row) {
        if (!(await client.query('SELECT 1 FROM rrhh.solicitud_ausencia WHERE id_solicitud = $1', [id])).rowCount) throw new NotFoundException('No se encontró la solicitud')
        throw new BadRequestException('La solicitud ya fue resuelta')
      }
      await audit(client, actorId, 'UPDATE', 'solicitud_ausencia', id, { estado: status, motivo_rechazo: reason ?? null })
      return toRequest(row)
    })
  }

  async recentAudit(employeeId?: number): Promise<AuditLog[]> {
    const rows = await this.db.query<AuditRow>(
      `SELECT a.id_auditoria, a.id_empleado_actor, a.accion, a.entidad, a.id_registro, a.valor_nuevo, a.fecha_hora,
         concat(e.nombre, ' ', e.apellido) AS actor
       FROM rrhh.auditoria a LEFT JOIN rrhh.empleado e ON e.id_empleado = a.id_empleado_actor
       WHERE ($1::integer IS NULL OR a.id_empleado_actor = $1)
       ORDER BY a.fecha_hora DESC LIMIT 20`, [employeeId ?? null])
    return rows.map(row => ({ id: row.id_auditoria, userId: row.id_empleado_actor ?? 0, username: row.actor ?? 'Sistema', employeeId: row.id_empleado_actor ?? 0,
      action: row.accion, details: `${row.entidad} #${row.id_registro ?? ''}${row.valor_nuevo ? ` · ${JSON.stringify(row.valor_nuevo)}` : ''}`,
      occurredAt: row.fecha_hora }))
  }

  async employeeExists(employeeId: number) {
    const [row] = await this.db.query<{ exists: boolean }>(
      'SELECT EXISTS (SELECT 1 FROM rrhh.empleado WHERE id_empleado = $1) AS exists', [employeeId])
    return row?.exists ?? false
  }

  async createModuleAudit(data: ModuleAuditInput & { entity: string; recordId: string; ipAddress: string | null }) {
    const previousValue = data.previousValue === undefined ? null : JSON.stringify(data.previousValue)
    const newValue = data.newValue === undefined ? null : JSON.stringify(data.newValue)
    const [row] = await this.db.query<{ id_auditoria: number; fecha_hora: string }>(
      `INSERT INTO rrhh.auditoria
         (id_empleado_actor, accion, entidad, id_registro, valor_anterior, valor_nuevo, ip)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7)
       RETURNING id_auditoria, fecha_hora`,
      [data.employeeId, data.action, data.entity, data.recordId, previousValue, newValue, data.ipAddress])
    return { id: row.id_auditoria, createdAt: row.fecha_hora }
  }

  async terminations(): Promise<TerminationProcess[]> {
    const rows = await this.db.query<{ id_desvinculacion:number; id_empleado:number; empleado:string; id_contrato:number|null; motivo:string; fecha_efectiva:string; estado:string; observaciones:string|null; creado_en:string }>(
      `SELECT d.id_desvinculacion, d.id_empleado, concat(e.nombre, ' ', e.apellido) empleado, d.id_contrato, d.motivo, d.fecha_efectiva, d.estado, d.observaciones, d.creado_en
       FROM rrhh.desvinculacion d JOIN rrhh.empleado e USING (id_empleado) ORDER BY d.fecha_efectiva DESC, d.id_desvinculacion DESC`)
    return rows.map(row => ({ id:row.id_desvinculacion, employeeId:row.id_empleado, employeeName:row.empleado, contractId:row.id_contrato ?? undefined, reason:row.motivo,
      effectiveDate:row.fecha_efectiva, status:row.estado as TerminationProcess['status'], notes:row.observaciones ?? undefined, createdAt:row.creado_en }))
  }

  async createTermination(data: { employeeId:number; contractId?:number; reason:string; effectiveDate:string; notes?:string }, actorId:number|null) {
    return this.db.transaction(async client => {
      if (!(await client.query('SELECT 1 FROM rrhh.empleado WHERE id_empleado=$1',[data.employeeId])).rowCount) throw new NotFoundException('Empleado no encontrado')
      if (data.contractId !== undefined && !(await client.query('SELECT 1 FROM rrhh.contrato WHERE id_contrato=$1 AND id_empleado=$2',[data.contractId,data.employeeId])).rowCount) throw new BadRequestException('El contrato no pertenece al empleado indicado')
      const [row] = (await client.query<{id_desvinculacion:number}>(
        `INSERT INTO rrhh.desvinculacion (id_empleado,id_contrato,motivo,fecha_efectiva,observaciones,creado_por)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING id_desvinculacion`, [data.employeeId,data.contractId ?? null,data.reason,data.effectiveDate,data.notes ?? null,actorId])).rows
      await audit(client, actorId, 'CREATE', 'desvinculacion', row.id_desvinculacion, data)
      return row.id_desvinculacion
    })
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

  async createEmployeeFromApplicant(applicantId: number, data: { email: string; name: string; surname: string; rut: string; phone?: string; address?: string; birthDate?: string; hireDate: string }, actorId: number | null) {
    try {
      return await this.db.transaction(async client => {
        const [applicant] = (await client.query<{ estado: string }>(
          'SELECT estado FROM rrhh.postulante WHERE id_postulante=$1 FOR UPDATE', [applicantId])).rows
        if (!applicant) throw new NotFoundException('No se encontró al postulante')
        if (applicant.estado !== 'Seleccionado') throw new BadRequestException('Solo se puede crear un empleado desde un postulante con estado Seleccionado')
        if ((await client.query('SELECT 1 FROM rrhh.empleado WHERE rut=$1 OR lower(email)=lower($2)', [data.rut,data.email])).rowCount) throw new ConflictException('Ya existe un empleado con ese RUT o correo')
        const [row] = (await client.query<{ id_empleado: number }>(
          `INSERT INTO rrhh.empleado (rut,nombre,apellido,email,telefono,direccion,fecha_nacimiento,fecha_ingreso)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id_empleado`,
          [data.rut,data.name,data.surname,data.email,data.phone ?? null,data.address ?? null,data.birthDate ?? null,data.hireDate])).rows
        await client.query("UPDATE rrhh.postulante SET estado='Contratado' WHERE id_postulante=$1", [applicantId])
        await audit(client, actorId, 'CREATE', 'empleado', row.id_empleado, { ...data, postulanteId: applicantId })
        await audit(client, actorId, 'UPDATE', 'postulante', applicantId, { estado_anterior: 'Seleccionado', estado: 'Contratado', id_empleado_creado: row.id_empleado })
        return row.id_empleado
      })
    } catch (error) {
      if ((error as {code?:string}).code === '23505') throw new ConflictException('Ya existe un empleado con ese RUT o correo')
      throw error
    }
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

  async createContract(data: { employeeId: number; startDate: string; endDate?: string; type: string; salary:number; cargoIds:number[]; schedule?: string; payPeriod?: string }, actorId: number | null) {
    return this.db.transaction(async client => {
      if (!(await client.query('SELECT 1 FROM rrhh.empleado WHERE id_empleado = $1', [data.employeeId])).rowCount) throw new NotFoundException('Empleado no encontrado')
      if(new Set(data.cargoIds).size!==data.cargoIds.length) throw new BadRequestException('No repitas cargos en el contrato')
      const [row] = (await client.query<{ id_contrato: number }>(
        `INSERT INTO rrhh.contrato (id_empleado, fecha_inicio, fecha_fin, tipo_contrato, sueldo_base, jornada, periodo_pago)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id_contrato`,
        [data.employeeId, data.startDate, data.endDate ?? null, data.type, data.salary, data.schedule ?? null, data.payPeriod ?? null])).rows
      for(const cargoId of data.cargoIds){
        if(!(await client.query('SELECT 1 FROM rrhh.cargo WHERE id_cargo=$1',[cargoId])).rowCount) throw new NotFoundException(`Cargo ${cargoId} no encontrado`)
        await client.query('INSERT INTO rrhh.contrato_cargo(id_contrato,id_cargo) VALUES($1,$2)',[row.id_contrato,cargoId])
      }
      await audit(client, actorId, 'CREATE', 'contrato', row.id_contrato, { id_contrato: row.id_contrato, ...data })
      return row.id_contrato
    })
  }

  // Campos de la solicitud y estado informado por Finanzas.
  async payrollRequests(status?: string, employeeId?: number): Promise<PayrollRequest[]> {
    const rows = await this.db.query<PayrollRequestRow>(
      `SELECT ${payrollRequestColumns} FROM rrhh.liquidacion
       WHERE ($1::text IS NULL OR estado_aprobacion = $1)
         AND ($2::int IS NULL OR id_empleado = $2)
       ORDER BY periodo DESC, id_liquidacion DESC`, [status ?? null, employeeId ?? null])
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

  async calculateNextPayrolls(actorId: number | null) {
    return this.db.transaction(async client => {
      const { rows } = await client.query<PayrollRow>(`
        WITH calendario AS (
          SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'America/Santiago')::date AS hoy
        ), proximas AS (
          SELECT c.id_empleado, c.id_contrato, pago.periodo, pago.fecha_pago,
                 round(c.sueldo_base * 0.8, 2) AS monto
          FROM rrhh.contrato c
          JOIN rrhh.empleado e USING (id_empleado)
          CROSS JOIN calendario
          CROSS JOIN LATERAL (
            SELECT fecha::date AS periodo, cierre.fecha_pago
            FROM generate_series(
              date_trunc('month', GREATEST(hoy, c.fecha_inicio)::timestamp),
              GREATEST(hoy, c.fecha_inicio, COALESCE((
                SELECT max(l.periodo) FROM rrhh.liquidacion l WHERE l.id_contrato = c.id_contrato
              ), hoy)) + interval '1 month',
              interval '1 month'
            ) AS meses(fecha)
            CROSS JOIN LATERAL (SELECT (fecha + interval '1 month')::date - 1 AS fecha_pago) cierre
            WHERE cierre.fecha_pago >= hoy
              AND (c.fecha_fin IS NULL OR fecha::date <= c.fecha_fin)
              AND NOT EXISTS (
                SELECT 1 FROM rrhh.liquidacion l
                WHERE l.id_contrato = c.id_contrato AND l.periodo = fecha::date
              )
            ORDER BY fecha_pago
            LIMIT 1
          ) pago
          WHERE c.estado = 'activo' AND e.estado = 'activo' AND c.sueldo_base > 0
            AND lower(btrim(c.periodo_pago)) = 'mensual'
        )
        INSERT INTO rrhh.liquidacion (id_empleado, id_contrato, periodo, monto_liquido, fecha_programada_pago)
        SELECT id_empleado, id_contrato, periodo, monto, fecha_pago
        FROM proximas WHERE monto > 0
        ON CONFLICT (id_contrato, periodo) DO NOTHING
        RETURNING ${payrollColumns}
      `)
      for (const row of rows) await audit(client, actorId, 'CREATE', 'liquidacion', row.id_liquidacion, row)
      return rows.map(toPayroll)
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

  // Resultado que notifica Finanzas. Un evento repetido devuelve el estado actual sin volver a aplicarlo.
  async recordFinancialResult(id: number, data: { eventId: string; financialOperationId: string; status: 'pendiente' | 'autorizada' | 'rechazada'; paidAmount?: number; executionDate?: string; financialMovementId?: string; rejectionReason?: string }, actorId: number | null) {
    return this.db.transaction(async client => {
      const [current] = (await client.query<{ estado_aprobacion: string; estado_autorizacion_financiera: string | null }>(
        'SELECT estado_aprobacion, estado_autorizacion_financiera FROM rrhh.liquidacion WHERE id_liquidacion = $1 FOR UPDATE', [id])).rows
      if (!current) throw new NotFoundException('Liquidación no encontrada')

      const inserted = await client.query(
        `INSERT INTO rrhh.liquidacion_evento_financiero (id_evento, id_liquidacion)
         VALUES ($1, $2) ON CONFLICT (id_evento) DO NOTHING`, [data.eventId, id])
      if (!inserted.rowCount) {
        const [previous] = (await client.query<{ id_liquidacion: number }>(
          'SELECT id_liquidacion FROM rrhh.liquidacion_evento_financiero WHERE id_evento = $1', [data.eventId])).rows
        if (previous.id_liquidacion !== id) throw new ConflictException('El ID de evento ya se usó para otra liquidación')
        const [row] = (await client.query<PayrollRow>(`SELECT ${payrollColumns} FROM rrhh.liquidacion WHERE id_liquidacion = $1`, [id])).rows
        return { duplicate: true, payroll: toPayroll(row) }
      }

      if (current.estado_aprobacion !== 'aprobada') throw new BadRequestException('Solo se puede registrar el resultado de liquidaciones aprobadas por RRHH')
      // pendiente → cualquier estado; autorizada → autorizada (p. ej. al ejecutarse el pago); rechazada es final.
      const previousStatus = current.estado_autorizacion_financiera
      if (previousStatus === 'rechazada') throw new ConflictException('La liquidación ya fue rechazada por Finanzas')
      if (previousStatus === 'autorizada' && data.status !== 'autorizada') throw new ConflictException('La liquidación ya fue autorizada por Finanzas')

      const [row] = (await client.query<PayrollRow>(
        `UPDATE rrhh.liquidacion SET id_operacion_financiera = $2, estado_autorizacion_financiera = $3, monto_pagado = $4,
           fecha_ejecucion_pago = $5, id_movimiento_financiero = $6, motivo_rechazo = $7
         WHERE id_liquidacion = $1 RETURNING ${payrollColumns}`,
        [id, data.financialOperationId, data.status, data.paidAmount ?? null, data.executionDate ?? null, data.financialMovementId ?? null, data.rejectionReason ?? null])).rows
      await audit(client, actorId, 'UPDATE', 'liquidacion', id, { id_evento: data.eventId, estado_autorizacion_financiera: data.status })
      return { duplicate: false, payroll: toPayroll(row) }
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

  async createAbsence(employeeId:number,typeName:string,startDate:string,endDate:string,days:number,reason:string) {
    return this.db.transaction(async client => {
      if (!(await client.query('SELECT 1 FROM rrhh.empleado WHERE id_empleado=$1 AND estado=\'activo\' FOR UPDATE',[employeeId])).rowCount) throw new NotFoundException('Empleado no encontrado o inactivo')
      const [type] = (await client.query<{id_tipo_ausencia:number}>(`SELECT id_tipo_ausencia FROM rrhh.tipo_ausencia WHERE nombre=$1`,[typeName])).rows
      if (!type) throw new BadRequestException('Tipo de ausencia inexistente')
      if ((await client.query(`SELECT 1 FROM rrhh.solicitud_ausencia WHERE id_empleado=$1 AND estado NOT IN ('rechazada','cancelada') AND fecha_inicio <= $3 AND fecha_fin >= $2`,[employeeId,startDate,endDate])).rowCount) throw new BadRequestException('Ya existe una solicitud en esas fechas')
      const [row] = (await client.query<RequestRow>(`INSERT INTO rrhh.solicitud_ausencia(id_empleado,id_tipo_ausencia,fecha_inicio,fecha_fin,dias_solicitados,motivo)
        VALUES($1,$2,$3,$4,$5,$6) RETURNING id_solicitud,id_empleado,$7::text tipo,fecha_inicio,fecha_fin,dias_solicitados,motivo,estado`,[employeeId,type.id_tipo_ausencia,startDate,endDate,days,reason,typeName])).rows
      await audit(client,employeeId,'CREATE','solicitud_ausencia',row.id_solicitud,row)
      return toRequest(row)
    })
  }

  async absenceTypes() {
    return this.db.query<{name:string;requiresDocument:boolean}>(`SELECT nombre AS name, requiere_documento AS "requiresDocument" FROM rrhh.tipo_ausencia ORDER BY nombre`)
  }

  // Indicadores calculados por las vistas rrhh.vw_kpi_* (sql/12_kpis_vistas.sql).
  async kpis(): Promise<KpiDashboard> {
    const [values, monthly, departments] = await Promise.all([
      this.db.query<{ codigo: string; nombre: string; nivel: KpiValue['level']; descripcion: string; formula: string; unidad: KpiValue['unit']; valor: string; meta: string | null; sentido: KpiValue['direction']; frecuencia: string; fuente: string; detalle: string | null; cumple_meta: boolean | null; fecha_calculo: string }>(
        'SELECT * FROM rrhh.vw_kpi_valores ORDER BY orden'),
      // Últimos 12 meses cerrados + mes en curso, consolidados para toda la empresa.
      this.db.query<{ periodo: string; dotacion_inicio: string; dotacion_fin: string; ingresos: string; egresos: string; disponibles: string; costo: string; ausencia: string }>(
        `SELECT d.periodo,
                sum(d.dotacion_inicio) AS dotacion_inicio, sum(d.dotacion_fin) AS dotacion_fin,
                sum(d.ingresos) AS ingresos, sum(d.egresos) AS egresos,
                sum(d.dias_habiles_disponibles) AS disponibles, sum(d.costo_nomina) AS costo,
                COALESCE((SELECT sum(a.dias_habiles_ausencia) FROM rrhh.vw_kpi_ausentismo_mensual a
                          WHERE a.mes = d.mes AND NOT a.es_vacaciones), 0) AS ausencia
         FROM rrhh.vw_kpi_dotacion_mensual d
         WHERE d.mes >= date_trunc('month', (now() AT TIME ZONE 'America/Santiago')) - interval '12 months'
         GROUP BY d.mes, d.periodo ORDER BY d.mes`),
      this.db.query<{ departamento: string; dotacion: string; costo: string; disponibles: string; ausencia: string; egresos: string }>(
        `WITH ref AS (SELECT (date_trunc('month', (now() AT TIME ZONE 'America/Santiago')) - interval '1 month')::date AS mes_cerrado,
                             (now() AT TIME ZONE 'America/Santiago')::date AS hoy)
         SELECT d.departamento,
                d.dotacion_fin AS dotacion, d.costo_nomina AS costo, d.dias_habiles_disponibles AS disponibles,
                COALESCE((SELECT sum(a.dias_habiles_ausencia) FROM rrhh.vw_kpi_ausentismo_mensual a
                          WHERE a.mes = ref.mes_cerrado AND a.departamento = d.departamento AND NOT a.es_vacaciones), 0) AS ausencia,
                (SELECT count(*) FROM rrhh.vw_kpi_empleado e
                 WHERE e.departamento = d.departamento AND e.fecha_egreso > ref.hoy - 365 AND e.fecha_egreso <= ref.hoy) AS egresos
         FROM rrhh.vw_kpi_dotacion_mensual d, ref
         WHERE d.mes = ref.mes_cerrado
         ORDER BY d.dotacion_fin DESC, d.departamento`),
    ])
    const rate = (part: number, total: number) => total > 0 ? Math.round((part / total) * 10000) / 100 : 0
    return {
      calculatedAt: values[0]?.fecha_calculo ?? today(),
      kpis: values.map(row => ({
        code: row.codigo, name: row.nombre, level: row.nivel, description: row.descripcion, formula: row.formula,
        unit: row.unidad, value: Number(row.valor), target: row.meta === null ? null : Number(row.meta),
        direction: row.sentido, frequency: row.frecuencia, source: row.fuente, detail: row.detalle, meetsTarget: row.cumple_meta,
      })),
      monthly: monthly.map(row => {
        const average = (Number(row.dotacion_inicio) + Number(row.dotacion_fin)) / 2
        return {
          period: row.periodo, headcount: Number(row.dotacion_fin), hires: Number(row.ingresos), exits: Number(row.egresos),
          turnoverRate: rate(Number(row.egresos), average), absenteeismRate: rate(Number(row.ausencia), Number(row.disponibles)),
          payrollCost: Number(row.costo),
        }
      }),
      departments: departments.map(row => ({
        department: row.departamento, headcount: Number(row.dotacion), payrollCost: Number(row.costo),
        absenteeismRate: rate(Number(row.ausencia), Number(row.disponibles)), exits12m: Number(row.egresos),
      })),
    }
  }
}

// Rol principal del empleado (el esquema permite varios; la demo usa uno).
const roleSubquery = `(SELECT r.nombre FROM rrhh.empleado_rol er JOIN rrhh.rol r USING (id_rol) WHERE er.id_empleado = e.id_empleado ORDER BY r.id_rol LIMIT 1)`

const today = () => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date())
  const part = (type: 'year' | 'month' | 'day') => parts.find(item => item.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')}`
}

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

const payrollRequestColumns = `id_liquidacion, id_empleado, id_contrato, to_char(periodo, 'YYYY-MM') AS periodo,
  monto_liquido, fecha_programada_pago, estado_aprobacion, estado_autorizacion_financiera`
const payrollColumns = `${payrollRequestColumns},
  id_operacion_financiera, monto_pagado, fecha_ejecucion_pago, id_movimiento_financiero, motivo_rechazo`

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
    financialAuthorizationStatus: row.estado_autorizacion_financiera ?? undefined,
  }
}

function toPayroll(row: PayrollRow): Payroll {
  return {
    ...toPayrollRequest(row),
    financialOperationId: row.id_operacion_financiera ?? undefined,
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
