import { Body, Controller, Get, Param, ParseIntPipe, Post, Query, UseGuards } from '@nestjs/common'
import { AuthService } from '../auth/auth.service'
import { ModuleApiKeyGuard } from '../auth/module-api-key.guard'
import { HrService } from './hr.service'

@UseGuards(ModuleApiKeyGuard)
@Controller('hr/modules')
export class ModuleApiController {
  constructor(private readonly auth: AuthService, private readonly hr: HrService) {}

  @Get(':moduleId/users')
  getModuleUsers(@Param('moduleId') moduleId: string, @Query('role') role?: string) {
    return this.auth.getModuleUsers(moduleId, role)
  }

  @Get(':moduleId/employees/:employeeId/eligibility')
  checkEmployeeEligibility(
    @Param('moduleId') moduleId: string,
    @Param('employeeId', ParseIntPipe) employeeId: number,
    @Query('requiredRole') requiredRole: string,
  ) {
    return this.auth.checkEmployeeCanPerform(moduleId, employeeId, requiredRole)
  }

  @Post(':moduleId/audit')
  createModuleAudit(@Param('moduleId') moduleId: string, @Body() body: unknown) {
    return this.hr.createModuleAudit(moduleId, body)
  }
}
