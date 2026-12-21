import { Global, Module } from '@nestjs/common';
import { HubPubSubService } from './hub-pubsub.service';
import { OfflineQueueService } from './offline-queue.service';
import { RealtimeController } from './realtime.controller';
import { RealtimeService } from './realtime.service';
import { SessionRegistryService } from './session-registry.service';
import { TcpGatewayService } from './tcp-gateway.service';

export { RealtimeService, TcpGatewayService };
export type { RealtimeEvent, RealtimeEventType } from './realtime.service';

@Global()
@Module({
  controllers: [RealtimeController],
  providers: [
    SessionRegistryService,
    HubPubSubService,
    OfflineQueueService,
    RealtimeService,
    TcpGatewayService,
  ],
  exports: [
    SessionRegistryService,
    HubPubSubService,
    OfflineQueueService,
    RealtimeService,
    TcpGatewayService,
  ],
})
export class RealtimeModule {}
