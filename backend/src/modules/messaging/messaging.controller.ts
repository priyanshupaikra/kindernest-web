import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { Tenant } from '../../common/decorators/tenant.decorator';
import { Roles } from '../../common/guards/rbac.guard';
import { TenantContext } from '../../common/middleware/tenant-context.middleware';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import {
  AnnouncementSchema,
  BroadcastSchema,
  CreateThreadSchema,
  NewsletterSchema,
  QuietHoursSchema,
  RescheduleBroadcastSchema,
  SendMessageSchema,
} from './messaging.schemas';
import { MessagingService } from './messaging.service';

@Controller()
@Roles('HQ_SUPER_ADMIN', 'BRANCH_ADMIN', 'TEACHER', 'STAFF')
export class MessagingController {
  constructor(private readonly messagingService: MessagingService) {}

  @Get('messages/threads')
  listThreads(@Tenant() ctx: TenantContext) {
    return this.messagingService.listThreads(ctx);
  }

  @Get('messages/threads/:id/messages')
  threadMessages(
    @Tenant() ctx: TenantContext,
    @Param('id') id: string,
    @Query('after') after?: string,
  ) {
    return this.messagingService.getThreadMessages(ctx, id, after);
  }

  @Post('messages/threads/:id/read')
  @HttpCode(HttpStatus.OK)
  markThreadRead(@Tenant() ctx: TenantContext, @Param('id') id: string) {
    return this.messagingService.markThreadRead(ctx, id);
  }

  @Post('messages/threads')
  @HttpCode(HttpStatus.CREATED)
  createThread(
    @Tenant() ctx: TenantContext,
    @Body(new ZodValidationPipe(CreateThreadSchema))
    body: ReturnType<typeof CreateThreadSchema.parse>,
  ) {
    return this.messagingService.createThread(ctx, body);
  }

  @Post('messages/threads/:id/messages')
  @HttpCode(HttpStatus.CREATED)
  sendMessage(
    @Tenant() ctx: TenantContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(SendMessageSchema))
    body: ReturnType<typeof SendMessageSchema.parse>,
  ) {
    return this.messagingService.sendMessage(ctx, id, body);
  }

  @Delete('messages/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteMessage(@Tenant() ctx: TenantContext, @Param('id') id: string) {
    await this.messagingService.deleteMessage(ctx, id);
  }

  @Post('announcements')
  @HttpCode(HttpStatus.CREATED)
  @Roles('HQ_SUPER_ADMIN', 'BRANCH_ADMIN', 'TEACHER')
  postAnnouncement(
    @Tenant() ctx: TenantContext,
    @Body(new ZodValidationPipe(AnnouncementSchema))
    body: ReturnType<typeof AnnouncementSchema.parse>,
  ) {
    return this.messagingService.postAnnouncement(ctx, body);
  }

  @Post('newsletters')
  @HttpCode(HttpStatus.CREATED)
  @Roles('HQ_SUPER_ADMIN', 'BRANCH_ADMIN')
  publishNewsletter(
    @Tenant() ctx: TenantContext,
    @Body(new ZodValidationPipe(NewsletterSchema))
    body: ReturnType<typeof NewsletterSchema.parse>,
  ) {
    return this.messagingService.publishNewsletter(ctx, body);
  }

  @Get('messaging/settings')
  @Roles('HQ_SUPER_ADMIN', 'BRANCH_ADMIN')
  getSettings(@Tenant() ctx: TenantContext) {
    return this.messagingService.getSettings(ctx);
  }

  @Put('messaging/settings')
  @Roles('HQ_SUPER_ADMIN', 'BRANCH_ADMIN')
  updateSettings(
    @Tenant() ctx: TenantContext,
    @Body(new ZodValidationPipe(QuietHoursSchema))
    body: ReturnType<typeof QuietHoursSchema.parse>,
  ) {
    return this.messagingService.updateSettings(ctx, body);
  }

  @Post('broadcasts')
  @HttpCode(HttpStatus.CREATED)
  @Roles('HQ_SUPER_ADMIN', 'BRANCH_ADMIN')
  sendBroadcast(
    @Tenant() ctx: TenantContext,
    @Body(new ZodValidationPipe(BroadcastSchema))
    body: ReturnType<typeof BroadcastSchema.parse>,
  ) {
    return this.messagingService.sendBroadcast(ctx, body);
  }

  @Get('broadcasts')
  @Roles('HQ_SUPER_ADMIN', 'BRANCH_ADMIN', 'TEACHER', 'STAFF', 'ACCOUNTANT', 'PARENT', 'STUDENT')
  listBroadcasts(@Tenant() ctx: TenantContext) {
    return this.messagingService.listBroadcasts(ctx);
  }

  @Patch('broadcasts/:id')
  @Roles('HQ_SUPER_ADMIN', 'BRANCH_ADMIN')
  rescheduleBroadcast(
    @Tenant() ctx: TenantContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(RescheduleBroadcastSchema))
    body: ReturnType<typeof RescheduleBroadcastSchema.parse>,
  ) {
    return this.messagingService.rescheduleBroadcast(ctx, id, body.scheduled_at);
  }

  @Delete('broadcasts/:id')
  @HttpCode(HttpStatus.OK)
  @Roles('HQ_SUPER_ADMIN', 'BRANCH_ADMIN')
  cancelBroadcast(@Tenant() ctx: TenantContext, @Param('id') id: string) {
    return this.messagingService.cancelBroadcast(ctx, id);
  }
}
