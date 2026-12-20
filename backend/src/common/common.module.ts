import { Global, Module } from '@nestjs/common';
import { AuditService } from './audit/audit.service';
import { NotificationClientService } from './notifications/notification-client.service';
import { NotificationPublisherService } from './notifications/notification-publisher.service';
import { RedisService } from './redis/redis.service';
import { StorageService } from './storage/storage.service';

@Global()
@Module({
  providers: [AuditService, RedisService, NotificationClientService, NotificationPublisherService, StorageService],
  exports: [AuditService, RedisService, NotificationClientService, NotificationPublisherService, StorageService],
})
export class CommonModule {}
