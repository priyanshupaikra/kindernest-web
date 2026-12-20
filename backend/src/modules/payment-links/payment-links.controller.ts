import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { Tenant } from '../../common/decorators/tenant.decorator';
import { Public } from '../../common/guards/public.decorator';
import { Roles } from '../../common/guards/rbac.guard';
import { TenantContext } from '../../common/middleware/tenant-context.middleware';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { PaymentLinksService } from './payment-links.service';

const CreateLinkSchema = z.object({ send_notification: z.boolean().default(false) });
const OrderSchema = z.object({
  invoice_id: z.string().uuid(),
  amount_minor: z.number().int().positive().optional(),
  return_url: z.string().url().max(500).optional(),
});
const VerifySchema = z.object({
  invoice_id: z.string().uuid(),
  gateway: z.enum(['cashfree', 'razorpay', 'payu']).optional(),
  txnid: z.string().min(1).max(100).optional(),
  order_id: z.string().min(1).optional(),
  razorpay_order_id: z.string().min(1).optional(),
  razorpay_payment_id: z.string().min(1).optional(),
  razorpay_signature: z.string().min(1).optional(),
  amount_minor: z.number().int().positive().optional(),
});

@Controller()
export class PaymentLinksController {
  constructor(private readonly links: PaymentLinksService) {}

  @Post('billing/students/:studentId/payment-link')
  @HttpCode(HttpStatus.OK)
  @Roles('HQ_SUPER_ADMIN', 'BRANCH_ADMIN', 'ACCOUNTANT')
  create(
    @Tenant() ctx: TenantContext,
    @Param('studentId') studentId: string,
    @Body(new ZodValidationPipe(CreateLinkSchema)) body: z.infer<typeof CreateLinkSchema>,
  ) {
    return this.links.createLink(ctx, studentId, body.send_notification);
  }

  @Public()
  @Get('pay/:token')
  summary(@Param('token') token: string) {
    return this.links.getLinkSummary(token);
  }

  @Public()
  @Post('pay/:token/order')
  @HttpCode(HttpStatus.OK)
  order(
    @Param('token') token: string,
    @Body(new ZodValidationPipe(OrderSchema)) body: z.infer<typeof OrderSchema>,
  ) {
    return this.links.createOrder(token, body.invoice_id, body.amount_minor, body.return_url);
  }

  @Public()
  @Post('pay/:token/verify')
  @HttpCode(HttpStatus.OK)
  verify(
    @Param('token') token: string,
    @Body(new ZodValidationPipe(VerifySchema)) body: z.infer<typeof VerifySchema>,
  ) {
    const { invoice_id, ...rest } = body;
    return this.links.verify(token, invoice_id, rest);
  }
}
