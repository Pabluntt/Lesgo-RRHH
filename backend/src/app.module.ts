import { Module } from '@nestjs/common'
import { JwtModule } from '@nestjs/jwt'
import { AuthController } from './auth/auth.controller'
import { AuthService } from './auth/auth.service'
import { JwtAuthGuard } from './auth/jwt-auth.guard'
import { HrController } from './hr/hr.controller'
import { PublicApplicationsController } from './hr/public-applications.controller'
import { ModuleApiController } from './hr/module-api.controller'
import { ModuleApiKeyGuard } from './auth/module-api-key.guard'
import { HrService } from './hr/hr.service'
import { HrRepository } from './hr/hr.repository'
import { DatabaseService } from './db/database.service'
import { HealthController } from './health.controller'

@Module({
  imports: [
    JwtModule.register({
      secret: process.env.JWT_SECRET ?? 'lesgo-rrhh-demo-secret-change-me',
      signOptions: { expiresIn: '8h' },
    }),
  ],
  controllers: [HealthController, AuthController, HrController, PublicApplicationsController, ModuleApiController],
  providers: [DatabaseService, HrRepository, AuthService, HrService, JwtAuthGuard, ModuleApiKeyGuard],
})
export class AppModule {}
