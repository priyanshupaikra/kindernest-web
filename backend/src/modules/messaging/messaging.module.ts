import { Module } from '@nestjs/common';
import { E2eeController } from './e2ee.controller';
import { E2eeService } from './e2ee.service';
import { MessagingController } from './messaging.controller';
import { MessagingService } from './messaging.service';

@Module({
  controllers: [MessagingController, E2eeController],
  providers: [MessagingService, E2eeService],
  exports: [MessagingService, E2eeService],
})
export class MessagingModule {}
