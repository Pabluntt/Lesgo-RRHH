import { Body, Controller, Get, Param, Post, Request, UseGuards } from '@nestjs/common'
import { AuthService } from './auth.service'
import { AuthenticatedRequest, JwtAuthGuard } from './jwt-auth.guard'

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('login')
  login(@Body() body?: { username?: string; password?: string }) {
    return this.authService.login(body?.username ?? '', body?.password ?? '')
  }

  @UseGuards(JwtAuthGuard)
  @Get('modules/:moduleId/access')
  checkModuleAccess(@Param('moduleId') moduleId: string, @Request() request: AuthenticatedRequest) {
    return this.authService.assertModuleAccess(moduleId, request.user)
  }
}
