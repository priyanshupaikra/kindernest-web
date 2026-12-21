import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { Tenant } from '../../common/decorators/tenant.decorator';
import { Roles } from '../../common/guards/rbac.guard';
import { TenantContext } from '../../common/middleware/tenant-context.middleware';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { AdminService } from './admin.service';

const ClassFeeItemSchema = z.object({
  id: z.string().optional(),
  title: z.string().min(1),
  description: z.string().max(500).optional(),
  category: z.enum(['ACTIVITY', 'SUBJECT', 'TUITION']).default('ACTIVITY'),
  amount_minor: z.number().int().nonnegative(),
  frequency: z.enum(['MONTHLY', 'TERM', 'ONE_TIME']).default('MONTHLY'),
});

const CreateRoomSchema = z.object({
  name: z.string().min(1),
  age_band: z.string().min(1),
  capacity: z.number().int().positive().optional(),
  max_ratio: z.number().int().positive().optional(),
  base_fee_minor: z.number().int().nonnegative().optional(),
  fee_items: z.array(ClassFeeItemSchema).optional(),
});

const UpdateRoomFeesSchema = z.object({
  base_fee_minor: z.number().int().nonnegative(),
  fee_items: z.array(ClassFeeItemSchema),
});

const CreateStudentSchema = z.object({
  first_name: z.string().min(1),
  last_name: z.string().min(1),
  dob: z.string(),
  room_id: z.string().uuid().optional(),
  allergens: z.array(z.string()).optional(),
});

const UpdateStudentSchema = z.object({
  first_name: z.string().min(1).optional(),
  last_name: z.string().min(1).optional(),
  status: z.enum(['PROSPECT', 'WAITLISTED', 'ACTIVE', 'SUSPENDED', 'INACTIVE', 'WITHDRAWN']).optional(),
  room_id: z.string().uuid().optional(),
  allergens: z.array(z.string()).optional(),
  dob: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  admission_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  interests: z.array(z.string()).optional(),
  hobbies: z.array(z.string()).optional(),
  admin_notes: z.string().max(1000).optional(),
});

const ScheduleDayEnum = z.enum(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);

const CreateScheduleSchema = z.object({
  day: ScheduleDayEnum,
  time: z.string().min(1).max(32),
  end_time: z.string().max(32).optional(),
  block: z.string().min(1).max(200),
  room_id: z.string().uuid().optional().nullable(),
  room: z.string().min(1).max(120),
});

const UpdateScheduleSchema = CreateScheduleSchema.partial();

const LinkParentSchema = z.object({
  email: z.string().email(),
  phone: z.string().min(6).optional(),
  full_name: z.string().optional(),
  password: z.string().min(6).optional(),
  relation: z.enum(['FATHER', 'MOTHER', 'GUARDIAN']).default('GUARDIAN'),
  can_pay: z.boolean().optional(),
  can_pickup: z.boolean().optional(),
});

const UpdateParentSchema = z.object({
  full_name: z.string().min(1).optional(),
  email: z.string().email().optional(),
  phone: z.string().min(6).optional(),
  relation: z.enum(['FATHER', 'MOTHER', 'GUARDIAN']).optional(),
});

const CalendarEventSchema = z.object({
  event_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  title: z.string().min(1).max(160),
  category: z.string().min(1).max(60).default('School Event'),
  description: z.string().max(500).optional(),
});

const UpdateCalendarEventSchema = CalendarEventSchema.partial();

@Controller('admin')
@Roles('HQ_SUPER_ADMIN', 'BRANCH_ADMIN')
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @Get('activities/summary')
  getActivitiesSummary(@Tenant() ctx: TenantContext, @Query('date') date?: string) {
    return this.adminService.getActivitiesSummary(ctx, date);
  }

  @Get('students/birthdays')
  getBirthdays(@Tenant() ctx: TenantContext, @Query('days') days?: string) {
    const parsed = days ? Math.max(1, Math.min(365, Number(days) || 14)) : 14;
    return this.adminService.getUpcomingBirthdays(ctx, parsed);
  }

  @Get('rooms')
  listRooms(@Tenant() ctx: TenantContext) {
    return this.adminService.listRooms(ctx);
  }

  @Post('rooms')
  @HttpCode(HttpStatus.CREATED)
  createRoom(
    @Tenant() ctx: TenantContext,
    @Body(new ZodValidationPipe(CreateRoomSchema)) body: ReturnType<typeof CreateRoomSchema.parse>,
  ) {
    return this.adminService.createRoom(ctx, body);
  }

  @Patch('rooms/:id/fees')
  updateRoomFees(
    @Tenant() ctx: TenantContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(UpdateRoomFeesSchema))
    body: ReturnType<typeof UpdateRoomFeesSchema.parse>,
  ) {
    return this.adminService.updateRoomFees(ctx, id, body);
  }

  @Get('guardian-requests')
  listGuardianRequests(@Tenant() ctx: TenantContext) {
    return this.adminService.listGuardianRequests(ctx);
  }

  @Post('guardian-requests/:id/approve')
  @HttpCode(HttpStatus.OK)
  approveGuardian(@Tenant() ctx: TenantContext, @Param('id') id: string) {
    return this.adminService.approveGuardianRequest(ctx, id);
  }

  @Post('guardian-requests/:id/reject')
  @HttpCode(HttpStatus.OK)
  rejectGuardian(@Tenant() ctx: TenantContext, @Param('id') id: string) {
    return this.adminService.rejectGuardianRequest(ctx, id);
  }

  @Get('students')
  listStudents(@Tenant() ctx: TenantContext) {
    return this.adminService.listStudentsWithParents(ctx);
  }

  @Post('students')
  @HttpCode(HttpStatus.CREATED)
  createStudent(
    @Tenant() ctx: TenantContext,
    @Body(new ZodValidationPipe(CreateStudentSchema))
    body: ReturnType<typeof CreateStudentSchema.parse>,
  ) {
    return this.adminService.createStudent(ctx, body);
  }

  @Patch('students/:id')
  updateStudent(
    @Tenant() ctx: TenantContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(UpdateStudentSchema))
    body: ReturnType<typeof UpdateStudentSchema.parse>,
  ) {
    return this.adminService.updateStudent(ctx, id, body);
  }

  @Delete('students/:id')
  @HttpCode(HttpStatus.OK)
  deleteStudent(@Tenant() ctx: TenantContext, @Param('id') id: string) {
    return this.adminService.deleteStudent(ctx, id);
  }

  @Post('students/:id/guardians')
  @HttpCode(HttpStatus.CREATED)
  linkParent(
    @Tenant() ctx: TenantContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(LinkParentSchema)) body: ReturnType<typeof LinkParentSchema.parse>,
  ) {
    return this.adminService.linkParentToStudent(ctx, id, body);
  }

  @Patch('students/:studentId/guardians/:guardianshipId')
  updateParentContact(
    @Tenant() ctx: TenantContext,
    @Param('studentId') studentId: string,
    @Param('guardianshipId') guardianshipId: string,
    @Body(new ZodValidationPipe(UpdateParentSchema)) body: ReturnType<typeof UpdateParentSchema.parse>,
  ) {
    return this.adminService.updateParentContact(ctx, studentId, guardianshipId, body);
  }

  @Post('students/:studentId/guardians/:guardianshipId/credentials')
  @HttpCode(HttpStatus.OK)
  generateParentCredentials(
    @Tenant() ctx: TenantContext,
    @Param('studentId') studentId: string,
    @Param('guardianshipId') guardianshipId: string,
  ) {
    return this.adminService.generateParentCredentials(ctx, studentId, guardianshipId);
  }

  @Post('students/:studentId/guardians/:guardianshipId/enter')
  @HttpCode(HttpStatus.OK)
  enterParentDashboard(
    @Tenant() ctx: TenantContext,
    @Param('studentId') studentId: string,
    @Param('guardianshipId') guardianshipId: string,
  ) {
    return this.adminService.enterParentDashboard(ctx, studentId, guardianshipId);
  }

  @Delete('students/:studentId/guardians/:guardianshipId')
  @HttpCode(HttpStatus.OK)
  unlinkParent(
    @Tenant() ctx: TenantContext,
    @Param('studentId') studentId: string,
    @Param('guardianshipId') guardianshipId: string,
  ) {
    return this.adminService.unlinkParentFromStudent(ctx, studentId, guardianshipId);
  }

  @Get('calendar')
  @Roles('HQ_SUPER_ADMIN', 'BRANCH_ADMIN', 'TEACHER', 'STAFF', 'ACCOUNTANT', 'PARENT', 'STUDENT')
  listCalendarEvents(@Tenant() ctx: TenantContext) {
    return this.adminService.listCalendarEvents(ctx);
  }

  @Post('calendar')
  @HttpCode(HttpStatus.CREATED)
  createCalendarEvent(
    @Tenant() ctx: TenantContext,
    @Body(new ZodValidationPipe(CalendarEventSchema))
    body: ReturnType<typeof CalendarEventSchema.parse>,
  ) {
    return this.adminService.createCalendarEvent(ctx, body);
  }

  @Patch('calendar/:id')
  updateCalendarEvent(
    @Tenant() ctx: TenantContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(UpdateCalendarEventSchema))
    body: ReturnType<typeof UpdateCalendarEventSchema.parse>,
  ) {
    return this.adminService.updateCalendarEvent(ctx, id, body);
  }

  @Delete('calendar/:id')
  @HttpCode(HttpStatus.OK)
  deleteCalendarEvent(@Tenant() ctx: TenantContext, @Param('id') id: string) {
    return this.adminService.deleteCalendarEvent(ctx, id);
  }

  @Get('schedules')
  getSchedules(
    @Tenant() ctx: TenantContext,
    @Query('roomId') roomId?: string,
    @Query('day') day?: string,
  ) {
    return this.adminService.getSchedules(ctx, { roomId, day });
  }

  @Post('schedules')
  createSchedule(
    @Tenant() ctx: TenantContext,
    @Body(new ZodValidationPipe(CreateScheduleSchema))
    body: ReturnType<typeof CreateScheduleSchema.parse>,
  ) {
    return this.adminService.createSchedule(ctx, body);
  }

  @Patch('schedules/:id')
  updateSchedule(
    @Tenant() ctx: TenantContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(UpdateScheduleSchema))
    body: ReturnType<typeof UpdateScheduleSchema.parse>,
  ) {
    return this.adminService.updateSchedule(ctx, id, body);
  }

  @Delete('schedules/:id')
  @HttpCode(HttpStatus.OK)
  deleteSchedule(@Tenant() ctx: TenantContext, @Param('id') id: string) {
    return this.adminService.deleteSchedule(ctx, id);
  }

  @Get('settings')
  getSettings(@Tenant() ctx: TenantContext) {
    return this.adminService.getAcademySettings(ctx);
  }

  @Patch('settings')
  updateSettings(
    @Tenant() ctx: TenantContext,
    @Body() body: Record<string, unknown>,
  ) {
    return this.adminService.updateAcademySettings(ctx, body);
  }
}
