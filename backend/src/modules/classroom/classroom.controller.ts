import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import { Tenant } from '../../common/decorators/tenant.decorator';
import { Roles } from '../../common/guards/rbac.guard';
import { TenantContext } from '../../common/middleware/tenant-context.middleware';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import {
  BatchActivitiesSchema,
  CreateIncidentAddendumSchema,
  CreateIncidentSchema,
  MediaUploadUrlSchema,
  MilestoneSchema,
  PinActivitySchema,
  UpdateActivitySchema,
} from './classroom.schemas';
import { ClassroomService } from './classroom.service';

@Controller()
@Roles('HQ_SUPER_ADMIN', 'BRANCH_ADMIN', 'TEACHER', 'STAFF')
export class ClassroomController {
  constructor(private readonly classroomService: ClassroomService) {}

  @Post('activities/batch')
  @HttpCode(HttpStatus.CREATED)
  batchActivities(
    @Tenant() ctx: TenantContext,
    @Body(new ZodValidationPipe(BatchActivitiesSchema))
    body: ReturnType<typeof BatchActivitiesSchema.parse>,
  ) {
    return this.classroomService.batchActivities(ctx, body);
  }

  @Get('activities')
  listActivities(
    @Tenant() ctx: TenantContext,
    @Query('room_id') room_id?: string,
    @Query('student_id') student_id?: string,
    @Query('type') type?: string,
  ) {
    return this.classroomService.listActivities(ctx, { room_id, student_id, type });
  }

  @Patch('activities/:id')
  updateActivity(
    @Tenant() ctx: TenantContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(UpdateActivitySchema))
    body: ReturnType<typeof UpdateActivitySchema.parse>,
  ) {
    return this.classroomService.updateActivity(ctx, id, body.data);
  }

  @Delete('activities/:id')
  @HttpCode(HttpStatus.OK)
  deleteActivity(@Tenant() ctx: TenantContext, @Param('id') id: string) {
    return this.classroomService.deleteActivity(ctx, id);
  }

  @Post('activities/:id/pin')
  @HttpCode(HttpStatus.OK)
  pinActivity(
    @Tenant() ctx: TenantContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(PinActivitySchema))
    body: ReturnType<typeof PinActivitySchema.parse>,
  ) {
    return this.classroomService.pinActivity(ctx, id, body.duration_hours);
  }

  @Post('media/upload-url')
  @Roles('HQ_SUPER_ADMIN', 'BRANCH_ADMIN', 'TEACHER', 'STAFF', 'PARENT')
  @HttpCode(HttpStatus.CREATED)
  createUploadUrl(
    @Tenant() ctx: TenantContext,
    @Body(new ZodValidationPipe(MediaUploadUrlSchema))
    body: ReturnType<typeof MediaUploadUrlSchema.parse>,
  ) {
    return this.classroomService.createUploadUrl(ctx, body);
  }

  @Post('media/:id/complete')
  @Roles('HQ_SUPER_ADMIN', 'BRANCH_ADMIN', 'TEACHER', 'STAFF', 'PARENT')
  @HttpCode(HttpStatus.ACCEPTED)
  completeMedia(@Tenant() ctx: TenantContext, @Param('id') id: string) {
    return this.classroomService.completeMediaUpload(ctx, id);
  }

  @Put('media/:id/upload')
  @Roles('HQ_SUPER_ADMIN', 'BRANCH_ADMIN', 'TEACHER', 'STAFF', 'PARENT')
  @HttpCode(HttpStatus.OK)
  uploadMediaDirect(
    @Tenant() ctx: TenantContext,
    @Param('id') id: string,
    @Req() req: { body?: unknown },
    @Headers('content-type') contentType?: string,
  ) {
    const buffer = Buffer.isBuffer(req.body)
      ? req.body
      : typeof req.body === 'string'
        ? Buffer.from(req.body, 'binary')
        : Buffer.alloc(0);
    return this.classroomService.uploadMediaDirect(ctx, id, buffer, contentType || 'image/jpeg');
  }

  @Post('milestones')
  @HttpCode(HttpStatus.CREATED)
  tagMilestones(
    @Tenant() ctx: TenantContext,
    @Body(new ZodValidationPipe(MilestoneSchema)) body: ReturnType<typeof MilestoneSchema.parse>,
  ) {
    return this.classroomService.tagMilestones(ctx, body);
  }

  @Get('students/:id/allergies')
  getAllergies(@Tenant() ctx: TenantContext, @Param('id') id: string) {
    return this.classroomService.getStudentAllergies(ctx, id);
  }

  @Get('students/:id/medications')
  getMedications(@Tenant() ctx: TenantContext, @Param('id') id: string) {
    return this.classroomService.getStudentMedications(ctx, id);
  }

  @Get('incidents')
  listIncidents(@Tenant() ctx: TenantContext, @Query('student_id') studentId?: string) {
    return this.classroomService.listIncidents(ctx, studentId);
  }

  @Post('incidents')
  @HttpCode(HttpStatus.CREATED)
  createIncident(
    @Tenant() ctx: TenantContext,
    @Body(new ZodValidationPipe(CreateIncidentSchema))
    body: ReturnType<typeof CreateIncidentSchema.parse>,
  ) {
    return this.classroomService.createIncident(ctx, body);
  }

  @Post('incidents/:id/addendum')
  @HttpCode(HttpStatus.CREATED)
  addAddendum(
    @Tenant() ctx: TenantContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(CreateIncidentAddendumSchema))
    body: ReturnType<typeof CreateIncidentAddendumSchema.parse>,
  ) {
    return this.classroomService.addIncidentAddendum(ctx, id, body.note);
  }

  @Get('lesson-plans')
  lessonPlans(
    @Tenant() ctx: TenantContext,
    @Query('room_id') roomId?: string,
    @Query('week') week?: string,
  ) {
    return this.classroomService.getLessonPlans(ctx, roomId, week);
  }

  @Get('menus/today')
  todayMenu(@Tenant() ctx: TenantContext, @Query('room_id') roomId?: string) {
    return this.classroomService.getTodayMenu(ctx, roomId);
  }
}
