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
} from '@nestjs/common';
import { Tenant } from '../../common/decorators/tenant.decorator';
import { Roles } from '../../common/guards/rbac.guard';
import { TenantContext } from '../../common/middleware/tenant-context.middleware';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import {
  AttendanceChargesSchema,
  AutopayConfigSchema,
  CollectInvoiceSchema,
  CreateChargeSchema,
  CreateRazorpayOrderSchema,
  CreateTuitionPlanSchema,
  GenerateMonthlyInvoicesSchema,
  ImportRatesSchema,
  LateFeeSchema,
  UpdateInvoiceAmountSchema,
  VerifyPaymentSchema,
  VerifyRazorpayPaymentSchema,
} from './billing.schemas';
import { BillingService } from './billing.service';

@Controller('billing')
@Roles('HQ_SUPER_ADMIN', 'BRANCH_ADMIN', 'ACCOUNTANT')
export class BillingController {
  constructor(private readonly billingService: BillingService) {}

  @Post('plans')
  @HttpCode(HttpStatus.CREATED)
  createPlan(
    @Tenant() ctx: TenantContext,
    @Body(new ZodValidationPipe(CreateTuitionPlanSchema))
    body: ReturnType<typeof CreateTuitionPlanSchema.parse>,
  ) {
    return this.billingService.createPlan(ctx, body);
  }

  @Post('rates/import')
  @HttpCode(HttpStatus.OK)
  importRates(
    @Tenant() ctx: TenantContext,
    @Query('dry_run') dryRun: string | undefined,
    @Body(new ZodValidationPipe(ImportRatesSchema))
    body: ReturnType<typeof ImportRatesSchema.parse>,
  ) {
    return this.billingService.importRates(ctx, body.csv, dryRun === 'true');
  }

  @Post('charges')
  @HttpCode(HttpStatus.CREATED)
  createCharge(
    @Tenant() ctx: TenantContext,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body(new ZodValidationPipe(CreateChargeSchema))
    body: ReturnType<typeof CreateChargeSchema.parse>,
  ) {
    return this.billingService.createCharge(ctx, idempotencyKey, body);
  }

  @Post('charges/attendance')
  @HttpCode(HttpStatus.CREATED)
  createAttendanceCharge(
    @Tenant() ctx: TenantContext,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body(new ZodValidationPipe(AttendanceChargesSchema))
    body: ReturnType<typeof AttendanceChargesSchema.parse>,
  ) {
    return this.billingService.createAttendanceCharge(ctx, idempotencyKey, body);
  }

  @Post('late-fees')
  @HttpCode(HttpStatus.CREATED)
  applyLateFee(
    @Tenant() ctx: TenantContext,
    @Body(new ZodValidationPipe(LateFeeSchema)) body: ReturnType<typeof LateFeeSchema.parse>,
  ) {
    return this.billingService.applyLateFee(ctx, body);
  }

  @Get('invoices')
  listInvoices(
    @Tenant() ctx: TenantContext,
    @Query('page') page?: string,
    @Query('page_size') pageSize?: string,
  ) {
    return this.billingService.listInvoices(ctx, Number(page) || 1, Number(pageSize) || 25);
  }

  @Post('invoices/generate-monthly')
  @HttpCode(HttpStatus.CREATED)
  generateMonthlyInvoices(
    @Tenant() ctx: TenantContext,
    @Body(new ZodValidationPipe(GenerateMonthlyInvoicesSchema))
    body: ReturnType<typeof GenerateMonthlyInvoicesSchema.parse>,
  ) {
    return this.billingService.generateMonthlyInvoices(ctx, body);
  }

  @Patch('invoices/:id')
  updateInvoiceAmount(
    @Tenant() ctx: TenantContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(UpdateInvoiceAmountSchema))
    body: ReturnType<typeof UpdateInvoiceAmountSchema.parse>,
  ) {
    return this.billingService.updateInvoiceAmount(ctx, id, body);
  }

  @Post('autopay')
  @HttpCode(HttpStatus.OK)
  autopay(
    @Tenant() ctx: TenantContext,
    @Body(new ZodValidationPipe(AutopayConfigSchema))
    body: ReturnType<typeof AutopayConfigSchema.parse>,
  ) {
    return this.billingService.runAutopay(ctx, body);
  }

  @Get('exports/:type')
  exportReport(@Tenant() ctx: TenantContext, @Param('type') type: 'tax' | 'settlement') {
    return this.billingService.exportReport(ctx, type);
  }

  @Post('invoices/:id/collect')
  @HttpCode(HttpStatus.OK)
  collectInvoice(
    @Tenant() ctx: TenantContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(CollectInvoiceSchema))
    body: ReturnType<typeof CollectInvoiceSchema.parse>,
  ) {
    return this.billingService.collectInvoice(ctx, id, body);
  }

  @Get('gateway')
  getGateway() {
    return { gateway: this.billingService.getActiveGateway() };
  }

  @Post('invoices/:id/payment/order')
  @HttpCode(HttpStatus.CREATED)
  createPaymentOrder(
    @Tenant() ctx: TenantContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(CreateRazorpayOrderSchema))
    body: ReturnType<typeof CreateRazorpayOrderSchema.parse>,
  ) {
    return this.billingService.createPaymentOrder(ctx, id, body.amount_minor);
  }

  @Post('invoices/:id/payment/verify')
  @HttpCode(HttpStatus.OK)
  verifyPayment(
    @Tenant() ctx: TenantContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(VerifyPaymentSchema))
    body: ReturnType<typeof VerifyPaymentSchema.parse>,
  ) {
    return this.billingService.verifyPayment(ctx, id, body);
  }

  @Post('invoices/:id/razorpay/order')
  @HttpCode(HttpStatus.CREATED)
  createRazorpayOrder(
    @Tenant() ctx: TenantContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(CreateRazorpayOrderSchema))
    body: ReturnType<typeof CreateRazorpayOrderSchema.parse>,
  ) {
    return this.billingService.createRazorpayOrder(ctx, id, body.amount_minor);
  }

  @Post('invoices/:id/razorpay/verify')
  @HttpCode(HttpStatus.OK)
  verifyRazorpayPayment(
    @Tenant() ctx: TenantContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(VerifyRazorpayPaymentSchema))
    body: ReturnType<typeof VerifyRazorpayPaymentSchema.parse>,
  ) {
    return this.billingService.verifyRazorpayPayment(ctx, id, body);
  }
}
