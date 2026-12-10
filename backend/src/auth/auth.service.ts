import { BadRequestException, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common'
import { HrService } from '../hr/hr.service'
import { HrRepository } from '../hr/hr.repository'
import { email, rut, text } from '../hr/validation'
import { JwtService } from '@nestjs/jwt'
import * as bcrypt from 'bcryptjs'
import { AuthenticatedUser, DemoUser } from './auth.types'
import { MODULE_ROLE_MAP } from '../hr/module-roles'

// Administrador de prueba en memoria; las cuentas creadas desde el formulario viven en rrhh.usuario.
const demoUsers: DemoUser[] = [
  {
    id: 1,
    username: 'admin',
    passwordHash: bcrypt.hashSync('admin123', 10),
    role: 'Administrador',
    employeeId: 1,
  },
]

@Injectable()
export class AuthService {
  constructor(private readonly jwtService: JwtService, private readonly hr: HrService, private readonly repository: HrRepository) {}

  assertModuleAccess(moduleId: string, user: AuthenticatedUser) {
    const roles = Object.prototype.hasOwnProperty.call(MODULE_ROLE_MAP, moduleId) ? MODULE_ROLE_MAP[moduleId] : undefined
    if (!roles) throw new BadRequestException('Módulo inválido')
    // RRHH conserva el acceso personal incluso para cuentas inactivas.
    if (moduleId === 'rrhh') return { moduleId, allowed: true }
    const assignedRoles=user.roles?.length?user.roles:[user.role]
    if (user.inactive && !assignedRoles.includes('Administrador')) {
      throw new ForbiddenException('Tu usuario está inactivo y solo puede acceder a sus gestiones personales en RRHH')
    }
    if (!assignedRoles.includes('Administrador') && !roles.some(role=>assignedRoles.includes(role))) {
      throw new ForbiddenException('Tu rol no tiene acceso a este módulo')
    }
    return { moduleId, allowed: true }
  }

  async getModuleUsers(moduleId: string, role?: string) {
    const moduleRoles = Object.prototype.hasOwnProperty.call(MODULE_ROLE_MAP, moduleId) ? MODULE_ROLE_MAP[moduleId] : undefined
    if (!moduleRoles) throw new BadRequestException('Módulo inválido')
    if (role !== undefined && !moduleRoles.includes(role)) throw new BadRequestException('El rol no pertenece al módulo indicado')
    return this.repository.moduleUsers(moduleRoles, role)
  }

  async checkEmployeeCanPerform(moduleId: string, employeeId: number, requiredRole: string) {
    const moduleRoles = Object.prototype.hasOwnProperty.call(MODULE_ROLE_MAP, moduleId) ? MODULE_ROLE_MAP[moduleId] : undefined
    if (!moduleRoles) throw new BadRequestException('Módulo inválido')
    if (!Number.isInteger(employeeId) || employeeId < 1) throw new BadRequestException('ID de empleado inválido')
    if (typeof requiredRole !== 'string' || !moduleRoles.includes(requiredRole)) {
      throw new BadRequestException('El rol requerido no pertenece al módulo indicado')
    }
    return { moduleId, ...(await this.repository.checkEmployeeCapability(employeeId, requiredRole)) }
  }

  async managedUsers(actor: AuthenticatedUser) {
    await this.hr.requireManager(actor)
    return this.repository.managedUsers()
  }

  async updateManagedUser(employeeId: number, body: { role?: string; roles?:string[]; status?: string; employeeStatus?: string; password?: string }, actor: AuthenticatedUser) {
    await this.hr.requireManager(actor)
    if (!Number.isInteger(employeeId) || employeeId < 1) throw new BadRequestException('Usuario inválido')
    const changes: { role?: string; roles?:string[]; status?: 'activo' | 'inactivo' | 'bloqueado'; employeeStatus?: 'activo' | 'inactivo'; passwordHash?: string } = {}
    if (body.role !== undefined) {
      if (typeof body.role !== 'string' || !body.role.trim()) throw new BadRequestException('Selecciona un rol válido')
      changes.role = text(body.role, 'Rol')
    }
    if(body.roles!==undefined){
      if(!Array.isArray(body.roles)||body.roles.some(role=>typeof role!=='string'||!role.trim())||new Set(body.roles).size!==body.roles.length) throw new BadRequestException('La lista de roles no es válida')
      const validRoles=await this.repository.roles()
      if(body.roles.some(role=>!validRoles.includes(role))) throw new BadRequestException('Uno de los roles seleccionados no existe')
      changes.roles=body.roles.map(role=>text(role,'Rol'))
    }
    if (body.status !== undefined) {
      if (typeof body.status !== 'string' || !['activo', 'inactivo', 'bloqueado'].includes(body.status)) throw new BadRequestException('Estado de usuario inválido')
      changes.status = body.status as 'activo' | 'inactivo' | 'bloqueado'
    }
    if (body.employeeStatus !== undefined) {
      if (body.employeeStatus !== 'activo' && body.employeeStatus !== 'inactivo') throw new BadRequestException('Estado de empleado inválido')
      changes.employeeStatus = body.employeeStatus
    }
    if (body.password !== undefined) {
      if (typeof body.password !== 'string' || body.password.length < 8 || Buffer.byteLength(body.password) > 72) {
        throw new BadRequestException('La contraseña debe tener al menos 8 caracteres y máximo 72 bytes')
      }
      changes.passwordHash = await bcrypt.hash(body.password, 10)
    }
    if (!Object.keys(changes).length) throw new BadRequestException('No hay cambios para guardar')
    await this.repository.updateManagedUser(employeeId, changes, actor.source === 'db' ? actor.employeeId : null)
    this.hr.addLog(actor, 'Actualizó usuario', `Empleado #${employeeId}${changes.roles ? `, roles ${changes.roles.join(', ')||'ninguno'}` : changes.role ? `, rol ${changes.role}` : ''}${changes.status ? `, estado ${changes.status}` : ''}${changes.passwordHash ? ', contraseña restablecida' : ''}`)
    const updated = (await this.repository.managedUsers()).find(user => user.id === employeeId)
    if (!updated) throw new BadRequestException('No se pudo recuperar el usuario actualizado')
    return updated
  }

  async createUser(body: { employeeId?: number; password: string; role: string; email?: string; name?: string; surname?: string; rut?: string }, actor: AuthenticatedUser) {
    await this.hr.requireManager(actor)
    if (!body.employeeId && body.email && body.name && body.surname && body.rut) {
      const legacyData = { email: email(body.email), name: text(body.name, 'Nombre'), surname: text(body.surname, 'Apellido'), rut: rut(body.rut), role: text(body.role, 'Rol') }
      if (typeof body.password !== 'string' || body.password.length < 8 || Buffer.byteLength(body.password) > 72) throw new BadRequestException('Contraseña: mínimo 8 caracteres y máximo 72 bytes')
      const employeeId = await this.repository.createEmployeeAndUser({ ...legacyData, passwordHash: await bcrypt.hash(body.password, 10) }, actor.source === 'db' ? actor.employeeId : null)
      this.hr.addLog(actor, 'Creó usuario', `Usuario ${legacyData.email}, empleado #${employeeId}, rol ${legacyData.role}`)
      return { id: employeeId, employeeId, username: legacyData.email, role: legacyData.role }
    }
    const employeeId = Number(body.employeeId)
    if (!Number.isInteger(employeeId) || employeeId < 1) throw new BadRequestException('Selecciona un empleado válido')
    const role = text(body.role, 'Rol')
    if (typeof body.password !== 'string' || body.password.length < 8 || Buffer.byteLength(body.password) > 72) throw new BadRequestException('Contraseña: mínimo 8 caracteres y máximo 72 bytes')
    const passwordHash = await bcrypt.hash(body.password, 10)
    // El admin de prueba no existe en rrhh.empleado, así que la auditoría queda sin actor.
    await this.repository.createUser({ employeeId, passwordHash, role }, actor.source === 'db' ? actor.employeeId : null)
    this.hr.addLog(actor, 'Creó usuario', `Empleado #${employeeId}, rol ${role}`)
    return { id: employeeId, employeeId, role }
  }

  async login(username: string, password: string) {
    if (typeof username !== 'string' || typeof password !== 'string') throw new UnauthorizedException('Credenciales inválidas')
    const identifier = username.trim().toLowerCase()
    const user = identifier.includes('@') ? await this.loginDatabase(identifier, password) : await this.loginDemo(identifier, password)
    const accessToken = await this.jwtService.signAsync({
      sub: user.id,
      username: user.username,
      role: user.role,
      roles:user.roles??[user.role],
      employeeId: user.employeeId,
      source: user.source,
    })

    return { accessToken, user }
  }

  private async loginDemo(username: string, password: string): Promise<AuthenticatedUser> {
    const account = demoUsers.find((user) => user.username === username)
    if (!account || !(await bcrypt.compare(password, account.passwordHash))) {
      throw new UnauthorizedException('Usuario o contraseña incorrectos')
    }
    return { id: account.id, username: account.username, role: account.role, roles:[account.role], employeeId: account.employeeId, source: 'demo' }
  }

  private async loginDatabase(email: string, password: string): Promise<AuthenticatedUser> {
    const account = await this.repository.findLogin(email)
    if (!account || !(await bcrypt.compare(password, account.password_hash))) {
      if (account) await this.repository.recordLogin(account.id_empleado, false)
      throw new UnauthorizedException('Usuario o contraseña incorrectos')
    }
    if (account.estado === 'bloqueado') throw new UnauthorizedException('La cuenta está bloqueada')
    await this.repository.recordLogin(account.id_empleado, true)
    const isAdmin = account.roles.includes('Administrador') || account.rol === 'Administrador'
    return {
      id: account.id_empleado,
      username: email,
      role: account.rol ?? 'Sin rol',
      roles: account.roles,
      employeeId: account.id_empleado,
      inactive: !isAdmin && (account.estado !== 'activo' || account.employee_status !== 'activo'),
      source: 'db',
    }
  }

  async verifyToken(token: string): Promise<AuthenticatedUser> {
    let payload: { sub: number; source?: string }
    try {
      payload = await this.jwtService.verifyAsync(token)
    } catch {
      throw new UnauthorizedException('Sesión inválida o expirada')
    }
    if (payload.source === 'db') {
      // Se relee la cuenta para reflejar bloqueos o cambios de rol hechos en la BD.
      const account = await this.repository.findAccount(payload.sub)
      if (!account || account.estado === 'bloqueado') throw new UnauthorizedException('Sesión inválida o expirada')
      const isAdmin = account.roles.includes('Administrador') || account.rol === 'Administrador'
      return {
        id: payload.sub,
        username: account.email,
        role: account.rol ?? 'Sin rol',
        roles: account.roles,
        employeeId: payload.sub,
        inactive: !isAdmin && (account.estado !== 'activo' || account.employee_status !== 'activo'),
        source: 'db',
      }
    }
    const account = demoUsers.find((user) => user.id === payload.sub)
    if (!account) throw new UnauthorizedException('Sesión inválida o expirada')
    return { id: account.id, username: account.username, role: account.role, roles:[account.role], employeeId: account.employeeId, source: 'demo' }
  }
}
