import { Body, Controller, Get, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { z } from 'zod';
import { Tenant } from '../../common/decorators/tenant.decorator';
import { Roles } from '../../common/guards/rbac.guard';
import { TenantContext } from '../../common/middleware/tenant-context.middleware';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { SubscriptionService } from './subscription.service';

const ValidateCouponSchema = z.object({
  base_price_inr: z.number().int().nonnegative(),
  coupon_code: z.string().trim().min(1),
});

const CheckoutSchema = z.object({
  plan_id: z.string().uuid(),
  cycle: z.enum(['MONTHLY', 'SIX_MONTH', 'YEARLY']),
  coupon_code: z.string().trim().optional(),
});

const VerifyCheckoutSchema = z.object({
  order_id: z.string().min(1),
  plan_id: z.string().uuid(),
  cycle: z.enum(['MONTHLY', 'SIX_MONTH', 'YEARLY']),
  coupon_code: z.string().trim().optional(),
});

@Controller('subscription')
export class SubscriptionController {
  constructor(private readonly subscriptionService: SubscriptionService) {}

  @Get('status')
  getStatus(@Tenant() ctx: TenantContext) {
    return this.subscriptionService.getOrgSubscriptionStatus(ctx.orgId);
  }

  @Get('pricing')
  getPricing() {
    return this.subscriptionService.getPricingCatalog();
  }

  @Get('plans')
  listPlans() {
    return this.subscriptionService.listPlans(false);
  }

  @Post('validate-coupon')
  @HttpCode(HttpStatus.OK)
  @Roles('BRANCH_ADMIN', 'HQ_SUPER_ADMIN', 'ACCOUNTANT')
  validateCoupon(
    @Body(new ZodValidationPipe(ValidateCouponSchema))
    body: ReturnType<typeof ValidateCouponSchema.parse>,
  ) {
    return this.subscriptionService.validateCouponForAmount(body.base_price_inr, body.coupon_code);
  }

  @Post('checkout')
  @HttpCode(HttpStatus.OK)
  @Roles('BRANCH_ADMIN', 'HQ_SUPER_ADMIN', 'ACCOUNTANT')
  createCheckout(
    @Tenant() ctx: TenantContext,
    @Body(new ZodValidationPipe(CheckoutSchema)) body: ReturnType<typeof CheckoutSchema.parse>,
  ) {
    return this.subscriptionService.createCashfreeCheckout(ctx, body);
  }

  @Post('verify')
  @HttpCode(HttpStatus.OK)
  @Roles('BRANCH_ADMIN', 'HQ_SUPER_ADMIN', 'ACCOUNTANT')
  verifyCheckout(
    @Tenant() ctx: TenantContext,
    @Body(new ZodValidationPipe(VerifyCheckoutSchema))
    body: ReturnType<typeof VerifyCheckoutSchema.parse>,
  ) {
    return this.subscriptionService.verifyCashfreeCheckout(ctx, body);
  }
}
