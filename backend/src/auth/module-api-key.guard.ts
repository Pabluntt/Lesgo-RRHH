import { CanActivate, ExecutionContext, ForbiddenException, Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common'
import { timingSafeEqual } from 'node:crypto'
import { MODULE_ROLE_MAP } from '../hr/module-roles'

interface ModuleApiRequest {
  headers: Record<string, string | string[] | undefined>
  params: { moduleId?: string }
}

@Injectable()
export class ModuleApiKeyGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<ModuleApiRequest>()
    const callerHeader = request.headers['x-caller-module']
    const keyHeader = request.headers['x-module-api-key']
    const callerModule = Array.isArray(callerHeader) ? callerHeader[0] : callerHeader
    const suppliedKey = Array.isArray(keyHeader) ? keyHeader[0] : keyHeader
    const rawKeys = process.env.MODULE_API_KEYS

    if (!rawKeys) throw new ServiceUnavailableException('La autenticación de módulos no está configurada')
    let moduleKeys: unknown
    try {
      moduleKeys = JSON.parse(rawKeys)
    } catch {
      throw new ServiceUnavailableException('La configuración de claves de módulos no es válida')
    }
    if (!moduleKeys || typeof moduleKeys !== 'object' || Array.isArray(moduleKeys)) {
      throw new ServiceUnavailableException('La configuración de claves de módulos no es válida')
    }
    if (!callerModule || !suppliedKey || !Object.prototype.hasOwnProperty.call(MODULE_ROLE_MAP, callerModule)) {
      throw new UnauthorizedException('Credenciales de módulo inválidas')
    }

    const expectedKey = (moduleKeys as Record<string, unknown>)[callerModule]
    if (typeof expectedKey !== 'string' || expectedKey.length < 64) {
      throw new ServiceUnavailableException('La clave configurada para el módulo no es válida')
    }
    if (!this.matches(suppliedKey, expectedKey)) {
      throw new UnauthorizedException('Credenciales de módulo inválidas')
    }

    const targetModule = request.params.moduleId
    if (targetModule && targetModule !== callerModule) {
      throw new ForbiddenException('La clave solo permite consultar datos de su propio módulo')
    }
    return true
  }

  private matches(supplied: string, expected: string) {
    const suppliedBuffer = Buffer.from(supplied)
    const expectedBuffer = Buffer.from(expected)
    return suppliedBuffer.length === expectedBuffer.length && timingSafeEqual(suppliedBuffer, expectedBuffer)
  }
}
