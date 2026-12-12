import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Query, UseGuards, Request } from '@nestjs/common'
import { AuthenticatedRequest, JwtAuthGuard } from '../auth/jwt-auth.guard'
import { HrService } from './hr.service'
import { AuthService } from '../auth/auth.service'

@UseGuards(JwtAuthGuard)
@Controller('hr')
export class HrController {
  constructor(private readonly hrService: HrService, private readonly auth: AuthService) {}

  @Post('users')
  createUser(@Body() body: Parameters<AuthService['createUser']>[0], @Request() request: AuthenticatedRequest) {
    return this.auth.createUser(body, request.user)
  }

  @Get('users')
  getUsers(@Request() request: AuthenticatedRequest) {
    return this.auth.managedUsers(request.user)
  }

  @Patch('users/:id')
  updateUser(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { role?: string; roles?:string[]; status?: string; employeeStatus?: string; password?: string },
    @Request() request: AuthenticatedRequest,
  ) {
    return this.auth.updateManagedUser(id, body, request.user)
  }

  @Post('employees')
  createEmployee(@Body() body: Parameters<HrService['createEmployee']>[0], @Request() request: AuthenticatedRequest) {
    return this.hrService.createEmployee(body, request.user)
  }

  @Post('applicants/:id/employee')
  createEmployeeFromApplicant(@Param('id', ParseIntPipe) id: number, @Body() body: Parameters<HrService['createEmployeeFromApplicant']>[1], @Request() request: AuthenticatedRequest) {
    return this.hrService.createEmployeeFromApplicant(id, body, request.user)
  }

  @Post('contracts')
  createContract(@Body() body: Parameters<HrService['createContract']>[0], @Request() request: AuthenticatedRequest) {
    return this.hrService.createContract(body, request.user)
  }

  @Get('job-catalog') getJobCatalog(@Query('module') module:string|undefined,@Request() request:AuthenticatedRequest) { return this.hrService.getJobCatalog(module,request.user) }

  @Post('profile')
  profile(@Body() body: Parameters<HrService['completeProfile']>[0], @Request() request: AuthenticatedRequest) {
    return this.hrService.completeProfile(body, request.user)
  }

  @Post('vacations')
  vacation(@Body() body: Parameters<HrService['createVacation']>[0], @Request() request: AuthenticatedRequest) {
    return this.hrService.createVacation(body, request.user)
  }

  @Get('absence-types') getAbsenceTypes() { return this.hrService.getAbsenceTypes() }
  @Post('requests') createAbsence(@Body() body: Parameters<HrService['createAbsence']>[0], @Request() request:AuthenticatedRequest) { return this.hrService.createAbsence(body,request.user) }

  @Get('dashboard')
  getDashboard(@Request() request: AuthenticatedRequest) {
    return this.hrService.getDashboard(request.user)
  }

  @Get('kpis')
  getKpis(@Request() request: AuthenticatedRequest) {
    return this.hrService.getKpis(request.user)
  }

  @Get('applicants')
  getApplicants(@Request() request: AuthenticatedRequest) {
    return this.hrService.getApplicants(request.user)
  }

  @Post('applicants')
  createApplicant(@Body() body: Parameters<HrService['createApplicant']>[0], @Request() request: AuthenticatedRequest) {
    return this.hrService.createApplicant(body, request.user)
  }

  @Patch('applicants/:id/status')
  updateApplicantStatus(@Param('id', ParseIntPipe) id:number, @Body() body:{status: import('./hr.types').Applicant['status']}, @Request() request:AuthenticatedRequest) {
    return this.hrService.updateApplicantStatus(id, body.status, request.user)
  }

  @Get('interviewers')
  getInterviewers(@Request() request: AuthenticatedRequest) {
    return this.hrService.getInterviewers(request.user)
  }

  @Post('applicants/:id/interviews')
  createApplicantInterview(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: Parameters<HrService['createApplicantInterview']>[1],
    @Request() request: AuthenticatedRequest,
  ) {
    return this.hrService.createApplicantInterview(id, body, request.user)
  }

  @Post('requests/:id/decision')
  decideRequest(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { decision: 'Aprobada' | 'Rechazada'; reason?: string },
    @Request() request: AuthenticatedRequest,
  ) {
    return this.hrService.decideRequest(id, body.decision, request.user, body.reason)
  }

  @Get('terminations')
  getTerminations(@Request() request: AuthenticatedRequest) {
    return this.hrService.getTerminations(request.user)
  }

  @Post('terminations')
  createTermination(@Body() body: Parameters<HrService['createTermination']>[0], @Request() request: AuthenticatedRequest) {
    return this.hrService.createTermination(body, request.user)
  }

  @Get('liquidaciones')
  getPayrolls(@Query('estado') status: string | undefined, @Request() request: AuthenticatedRequest) {
    return this.hrService.getPayrolls(status, request.user)
  }

  @Get('liquidaciones/mias')
  getMyPayrolls(@Request() request: AuthenticatedRequest) {
    return this.hrService.getMyPayrolls(request.user)
  }

  @Post('liquidaciones')
  createPayroll(@Body() body: Parameters<HrService['createPayroll']>[0], @Request() request: AuthenticatedRequest) {
    return this.hrService.createPayroll(body, request.user)
  }

  @Post('liquidaciones/calcular')
  calculateNextPayrolls(@Request() request: AuthenticatedRequest) {
    return this.hrService.calculateNextPayrolls(request.user)
  }

  @Post('liquidaciones/:id/decision')
  decidePayroll(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { decision: 'Aprobada' | 'Rechazada' },
    @Request() request: AuthenticatedRequest,
  ) {
    return this.hrService.decidePayroll(id, body.decision, request.user)
  }

  @Post('liquidaciones/:id/resultado-financiero')
  recordFinancialResult(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: Parameters<HrService['recordFinancialResult']>[1],
    @Request() request: AuthenticatedRequest,
  ) {
    return this.hrService.recordFinancialResult(id, body, request.user)
  }

  @Post('contracts/:id/renew')
  renewContract(@Param('id', ParseIntPipe) id: number, @Request() request: AuthenticatedRequest) {
    return this.hrService.renewContract(id, request.user)
  }

  @Post('contracts/:id/terminate')
  terminateContract(@Param('id', ParseIntPipe) id: number, @Request() request: AuthenticatedRequest) {
    return this.hrService.terminateContract(id, request.user)
  }
}
