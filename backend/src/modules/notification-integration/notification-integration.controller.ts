import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Tenant } from '../../common/decorators/tenant.decorator';
import { Public } from '../../common/guards/public.decorator';
import { TenantContext } from '../../common/middleware/tenant-context.middleware';
import { NotificationIntegrationAuthGuard } from './integration-auth.guard';
import { DeliveryRequest, NotificationIntegrationService } from './notification-integration.service';

/**
 * Endpoints the Notification Service calls on this backend.
 * Mounted at /api/notification-integration (outside the /api/v1 prefix, because
 * the notification service builds that exact URL — see main.ts exclude list).
 */
@Controller('api/notification-integration')
@Public() // not a user-JWT route: authenticated by NotificationIntegrationAuthGuard
@UseGuards(NotificationIntegrationAuthGuard)
export class NotificationIntegrationController {
  constructor(private readonly service: NotificationIntegrationService) {}

  @Get('recipients')
  async recipients(@Query('tenantId') tenantId: string, @Query('payload') payload?: string) {
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = payload ? (JSON.parse(payload) as Record<string, unknown>) : null;
    } catch {
      parsed = null;
    }
    return this.service.resolveRecipients(tenantId, parsed);
  }

  @Post('deliveries')
  @HttpCode(HttpStatus.OK)
  deliveries(
    @Body() body: DeliveryRequest,
    @Headers('x-idempotency-key') idempotencyKey?: string,
  ) {
    return this.service.recordInAppDelivery(body, idempotencyKey || `${body.tenantId}:${body.deliveryId}`);
  }
}

/** The signed-in user's own inbox, under the normal /api/v1 prefix and JWT auth. */
@Controller('notifications')
export class NotificationInboxController {
  constructor(private readonly service: NotificationIntegrationService) {}

  @Get()
  list(@Tenant() ctx: TenantContext, @Query('limit') limit?: string) {
    return this.service.list(ctx, limit ? Number(limit) : 30);
  }

  @Patch('read-all')
  readAll(@Tenant() ctx: TenantContext) {
    return this.service.markAllRead(ctx);
  }

  @Patch(':id/read')
  read(@Tenant() ctx: TenantContext, @Param('id') id: string) {
    return this.service.markRead(ctx, id);
  }
}
