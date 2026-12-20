import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { Tenant } from '../../common/decorators/tenant.decorator';
import { Roles } from '../../common/guards/rbac.guard';
import { TenantContext } from '../../common/middleware/tenant-context.middleware';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import {
  ClockInSchema,
  ClockOutSchema,
  CreateCredentialSchema,
  CreateStaffSchema,
  InviteStaffSchema,
  TimeOffSchema,
  UpdateStaffSchema,
} from './workforce.schemas';
import { WorkforceService } from './workforce.service';

@Controller()
export class WorkforceController {
  constructor(private readonly workforceService: WorkforceService) {}

  @Get('staff')
  @Roles('HQ_SUPER_ADMIN', 'BRANCH_ADMIN')
  listStaff(@Tenant() ctx: TenantContext) {
    return this.workforceService.listStaff(ctx);
  }

  @Post('staff')
  @HttpCode(HttpStatus.CREATED)
  @Roles('HQ_SUPER_ADMIN', 'BRANCH_ADMIN')
  addStaff(
    @Tenant() ctx: TenantContext,
    @Body(new ZodValidationPipe(CreateStaffSchema))
    body: ReturnType<typeof CreateStaffSchema.parse>,
  ) {
    const items = 'staff' in body ? body.staff : [body];
    return this.workforceService.addStaff(ctx, items);
  }

  @Post('staff/:id/enter')
  @HttpCode(HttpStatus.OK)
  @Roles('HQ_SUPER_ADMIN', 'BRANCH_ADMIN')
  enterStaff(@Tenant() ctx: TenantContext, @Param('id') id: string) {
    return this.workforceService.enterStaff(ctx, id);
  }

  @Post('staff/invite')
  @HttpCode(HttpStatus.OK)
  @Roles('HQ_SUPER_ADMIN', 'BRANCH_ADMIN')
  inviteStaff(
    @Tenant() ctx: TenantContext,
    @Body(new ZodValidationPipe(InviteStaffSchema))
    body: ReturnType<typeof InviteStaffSchema.parse>,
  ) {
    return this.workforceService.inviteStaff(ctx, body.staff_ids);
  }

  @Get('staff/:id/credentials')
  @Roles('HQ_SUPER_ADMIN', 'BRANCH_ADMIN')
  getStaffCredentials(@Tenant() ctx: TenantContext, @Param('id') id: string) {
    return this.workforceService.getStaffCredentials(ctx, id);
  }

  @Post('staff/:id/credentials')
  @HttpCode(HttpStatus.CREATED)
  @Roles('HQ_SUPER_ADMIN', 'BRANCH_ADMIN')
  addCredential(
    @Tenant() ctx: TenantContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(CreateCredentialSchema))
    body: ReturnType<typeof CreateCredentialSchema.parse>,
  ) {
    return this.workforceService.addCredential(ctx, id, body);
  }

  @Post('staff/:id/generate-credentials')
  @HttpCode(HttpStatus.OK)
  @Roles('HQ_SUPER_ADMIN', 'BRANCH_ADMIN')
  generateStaffCredentials(@Tenant() ctx: TenantContext, @Param('id') id: string) {
    return this.workforceService.generateStaffCredentials(ctx, id);
  }

  @Patch('staff/:id')
  @Roles('HQ_SUPER_ADMIN', 'BRANCH_ADMIN')
  updateStaff(
    @Tenant() ctx: TenantContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(UpdateStaffSchema))
    body: ReturnType<typeof UpdateStaffSchema.parse>,
  ) {
    return this.workforceService.updateStaff(ctx, id, body);
  }

  @Delete('staff/:id')
  @HttpCode(HttpStatus.OK)
  @Roles('HQ_SUPER_ADMIN', 'BRANCH_ADMIN')
  deleteStaff(@Tenant() ctx: TenantContext, @Param('id') id: string) {
    return this.workforceService.deleteStaff(ctx, id);
  }

  @Get('schedules/mine')
  @Roles('TEACHER', 'STAFF', 'BRANCH_ADMIN', 'HQ_SUPER_ADMIN')
  mySchedule(
    @Tenant() ctx: TenantContext,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.workforceService.getMySchedule(ctx, from, to);
  }

  @Post('time/clock-in')
  @HttpCode(HttpStatus.CREATED)
  @Roles('TEACHER', 'STAFF', 'BRANCH_ADMIN', 'HQ_SUPER_ADMIN')
  clockIn(
    @Tenant() ctx: TenantContext,
    @Body(new ZodValidationPipe(ClockInSchema)) body: ReturnType<typeof ClockInSchema.parse>,
  ) {
    return this.workforceService.clockIn(ctx, body);
  }

  @Post('time/clock-out')
  @HttpCode(HttpStatus.OK)
  @Roles('TEACHER', 'STAFF', 'BRANCH_ADMIN', 'HQ_SUPER_ADMIN')
  clockOut(
    @Tenant() ctx: TenantContext,
    @Body(new ZodValidationPipe(ClockOutSchema)) body: ReturnType<typeof ClockOutSchema.parse>,
  ) {
    return this.workforceService.clockOut(ctx, body.entry_id);
  }

  @Get('time/timecards')
  @Roles('HQ_SUPER_ADMIN', 'BRANCH_ADMIN', 'ACCOUNTANT')
  getTimecards(@Tenant() ctx: TenantContext, @Query('period') period?: string) {
    return this.workforceService.getTimecards(ctx, period, false);
  }

  @Get('time/timecards/mine')
  @Roles('TEACHER', 'STAFF', 'BRANCH_ADMIN', 'HQ_SUPER_ADMIN')
  getMyTimecards(@Tenant() ctx: TenantContext, @Query('period') period?: string) {
    return this.workforceService.getTimecards(ctx, period, true);
  }

  @Post('time-off')
  @HttpCode(HttpStatus.CREATED)
  @Roles('TEACHER', 'STAFF', 'BRANCH_ADMIN', 'HQ_SUPER_ADMIN')
  submitTimeOff(
    @Tenant() ctx: TenantContext,
    @Body(new ZodValidationPipe(TimeOffSchema)) body: ReturnType<typeof TimeOffSchema.parse>,
  ) {
    return this.workforceService.submitTimeOff(ctx, body);
  }

  @Get('credentials/mine')
  @Roles('TEACHER', 'STAFF', 'BRANCH_ADMIN', 'HQ_SUPER_ADMIN')
  getMyCredentials(@Tenant() ctx: TenantContext) {
    return this.workforceService.getMyCredentials(ctx);
  }

  @Get('payroll/export')
  @Roles('HQ_SUPER_ADMIN', 'BRANCH_ADMIN', 'ACCOUNTANT')
  @Header('Content-Type', 'text/csv')
  exportPayroll(@Tenant() ctx: TenantContext, @Query('period') period?: string) {
    return this.workforceService.exportPayrollCsv(ctx, period);
  }
}
