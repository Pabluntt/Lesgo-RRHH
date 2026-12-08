import { Controller, Get, Param, ParseIntPipe, Query, UseGuards } from '@nestjs/common'
import { AuthService } from '../auth/auth.service'
import { ModuleApiKeyGuard } from '../auth/module-api-key.guard'

@UseGuards(ModuleApiKeyGuard)
@Controller('hr/modules')
export class ModuleApiController {
  constructor(private readonly auth: AuthService) {}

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
}
