import { Body, Controller, Get, HttpCode, HttpStatus, Param, Patch, Post, Query } from '@nestjs/common';
import { Role } from '@prisma/client';
import { Tenant } from '../../common/decorators/tenant.decorator';
import { Roles } from '../../common/guards/rbac.guard';
import { TenantContext } from '../../common/middleware/tenant-context.middleware';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import {
  CreateBranchSchema,
  CreateGlobalUserSchema,
  OnboardSchoolSchema,
  UpdateSchoolLogoSchema,
} from './super-admin.schemas';
import { SuperAdminService } from './super-admin.service';

@Controller('super-admin')
@Roles('HQ_SUPER_ADMIN')
export class SuperAdminController {
  constructor(private readonly superAdminService: SuperAdminService) {}

  @Get('overview')
  overview() {
    return this.superAdminService.getOverview();
  }

  @Get('schools')
  listSchools() {
    return this.superAdminService.listSchools();
  }

  @Post('onboard')
  @HttpCode(HttpStatus.CREATED)
  onboardSchool(
    @Tenant() ctx: TenantContext,
    @Body(new ZodValidationPipe(OnboardSchoolSchema))
    body: ReturnType<typeof OnboardSchoolSchema.parse>,
  ) {
    return this.superAdminService.onboardSchool(ctx, body);
  }

  @Post('schools/:orgId/branches')
  @HttpCode(HttpStatus.CREATED)
  addBranch(
    @Tenant() ctx: TenantContext,
    @Param('orgId') orgId: string,
    @Body(new ZodValidationPipe(CreateBranchSchema))
    body: ReturnType<typeof CreateBranchSchema.parse>,
  ) {
    return this.superAdminService.addBranch(ctx, orgId, body);
  }

  @Patch('schools/:orgId/logo')
  updateSchoolLogo(
    @Param('orgId') orgId: string,
    @Body(new ZodValidationPipe(UpdateSchoolLogoSchema))
    body: ReturnType<typeof UpdateSchoolLogoSchema.parse>,
  ) {
    return this.superAdminService.updateSchoolLogo(orgId, body.logo_url);
  }

  @Post('schools/:orgId/regenerate-admin-password')
  @HttpCode(HttpStatus.OK)
  regenerateAdminPassword(@Tenant() ctx: TenantContext, @Param('orgId') orgId: string) {
    return this.superAdminService.regenerateAdminPassword(ctx, orgId);
  }

  @Get('users')
  listUsers() {
    return this.superAdminService.listUsers();
  }

  @Post('users')
  @HttpCode(HttpStatus.CREATED)
  createUser(
    @Tenant() ctx: TenantContext,
    @Body(new ZodValidationPipe(CreateGlobalUserSchema))
    body: ReturnType<typeof CreateGlobalUserSchema.parse>,
  ) {
    return this.superAdminService.createUser(ctx, {
      ...body,
      role: body.role as Role,
    });
  }

  @Get('audit')
  listAudit() {
    return this.superAdminService.listAuditLogs();
  }

  @Get('school-data')
  schoolData(@Tenant() ctx: TenantContext, @Query('orgId') orgId?: string) {
    return this.superAdminService.getSchoolData(ctx, orgId);
  }

  @Post('schools/:orgId/enter')
  @HttpCode(HttpStatus.OK)
  enterSchool(
    @Tenant() ctx: TenantContext,
    @Param('orgId') orgId: string,
    @Body() body?: { branch_id?: string },
  ) {
    return this.superAdminService.enterSchool(ctx, orgId, body?.branch_id);
  }
}
