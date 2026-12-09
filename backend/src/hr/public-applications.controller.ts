import { Body, Controller, Post } from '@nestjs/common'
import { HrService } from './hr.service'

/** Endpoint anónimo limitado a crear postulaciones desde sitios públicos. */
@Controller('public/postulaciones')
export class PublicApplicationsController {
  constructor(private readonly hrService:HrService) {}

  @Post()
  submit(@Body() body:Parameters<HrService['submitPublicApplicant']>[0]) {
    return this.hrService.submitPublicApplicant(body)
  }
}
