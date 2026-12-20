import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { CommonModule } from './common/common.module';
import { RbacGuard } from './common/guards/rbac.guard';
import { TenantAuthGuard } from './common/guards/tenant-auth.guard';
import { AdminModule } from './modules/admin/admin.module';
import { AdmissionsModule } from './modules/admissions/admissions.module';
import { AttendanceModule } from './modules/attendance/attendance.module';
import { AuthModule } from './modules/auth/auth.module';
import { BillingModule } from './modules/billing/billing.module';
import { ClassroomModule } from './modules/classroom/classroom.module';
import { FamilyModule } from './modules/family/family.module';
import { HealthController } from './modules/health/health.controller';
import { MessagingModule } from './modules/messaging/messaging.module';
import { NotificationIntegrationModule } from './modules/notification-integration/notification-integration.module';
import { RealtimeModule } from './modules/realtime/realtime.module';
import { StudentModule } from './modules/student/student.module';
import { SubscriptionGuard } from './modules/subscription/subscription.guard';
import { SubscriptionModule } from './modules/subscription/subscription.module';
import { SuperAdminModule } from './modules/super-admin/super-admin.module';
import { WebhooksModule } from './modules/webhooks/webhooks.module';
import { WorkforceModule } from './modules/workforce/workforce.module';
import { PaymentLinksModule } from './modules/payment-links/payment-links.module';
import { PrismaModule } from './prisma/prisma.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    CommonModule,
    PrismaModule,
    PaymentLinksModule,
    RealtimeModule,
    AuthModule,
    AdminModule,
    AdmissionsModule,
    WorkforceModule,
    AttendanceModule,
    ClassroomModule,
    BillingModule,
    WebhooksModule,
    MessagingModule,
    NotificationIntegrationModule,
    FamilyModule,
    StudentModule,
    SubscriptionModule,
    SuperAdminModule,
  ],
  controllers: [HealthController],
  providers: [
    {
      provide: APP_GUARD,
      useClass: TenantAuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: RbacGuard,
    },
    {
      provide: APP_GUARD,
      useClass: SubscriptionGuard,
    },
  ],
})
export class AppModule {}
