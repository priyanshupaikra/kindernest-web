import { Module } from '@nestjs/common';
import { BillingController } from './billing.controller';
import { GatewayConfigService } from './gateway-config.service';
import { BillingService } from './billing.service';

@Module({
  controllers: [BillingController],
  providers: [BillingService, GatewayConfigService],
  exports: [BillingService, GatewayConfigService],
})
export class BillingModule {}
