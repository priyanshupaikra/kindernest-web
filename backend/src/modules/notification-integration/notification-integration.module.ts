import { Module } from '@nestjs/common';
import { NotificationIntegrationAuthGuard } from './integration-auth.guard';
import {
  NotificationInboxController,
  NotificationIntegrationController,
} from './notification-integration.controller';
import { NotificationIntegrationService } from './notification-integration.service';

@Module({
  controllers: [NotificationIntegrationController, NotificationInboxController],
  providers: [NotificationIntegrationService, NotificationIntegrationAuthGuard],
  exports: [NotificationIntegrationService],
})
export class NotificationIntegrationModule {}
