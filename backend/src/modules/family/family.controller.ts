import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import { Tenant } from '../../common/decorators/tenant.decorator';
import { Roles } from '../../common/guards/rbac.guard';
import { TenantContext } from '../../common/middleware/tenant-context.middleware';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import {
  CreateRazorpayOrderSchema,
  VerifyPaymentSchema,
  VerifyRazorpayPaymentSchema,
} from '../billing/billing.schemas';
import {
  AttachPaymentMethodSchema,
  CreateImmunizationSchema,
  CreatePickupSchema,
  FamilyAbsenceSchema,
  FamilySendMessageSchema,
  OneTimePickupSchema,
  ParentPhotoSchema,
  PayInvoiceSchema,
  ReportMediaSchema,
  SubmitFormSchema,
  UpdateAllergiesSchema,
} from './family.schemas';
import { FamilyService } from './family.service';

const FamilyReactionSchema = z.object({
  emoji: z.string().trim().min(1).max(16),
});

@Controller('family')
@Roles('PARENT', 'HQ_SUPER_ADMIN', 'BRANCH_ADMIN')
export class FamilyController {
  constructor(private readonly familyService: FamilyService) {}

  @Get('feed')
  feed(
    @Tenant() ctx: TenantContext,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    return this.familyService.getFeed(ctx, cursor, Number(limit) || 20);
  }

  @Put('feed/:id/reaction')
  @HttpCode(HttpStatus.OK)
  setFeedReaction(
    @Tenant() ctx: TenantContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(FamilyReactionSchema))
    body: ReturnType<typeof FamilyReactionSchema.parse>,
  ) {
    return this.familyService.setFeedReaction(ctx, id, body.emoji);
  }

  @Delete('feed/:id/reaction')
  @HttpCode(HttpStatus.NO_CONTENT)
  async removeFeedReaction(@Tenant() ctx: TenantContext, @Param('id') id: string) {
    await this.familyService.removeFeedReaction(ctx, id);
  }

  @Get('status')
  status(@Tenant() ctx: TenantContext) {
    return this.familyService.getStatus(ctx);
  }

  @Get('daily')
  daily(
    @Tenant() ctx: TenantContext,
    @Query('student_id') studentId?: string,
    @Query('date') date?: string,
  ) {
    return this.familyService.getDailySummary(ctx, studentId, date);
  }

  @Get('daily/export')
  dailyExport(
    @Tenant() ctx: TenantContext,
    @Query('student_id') studentId?: string,
    @Query('date') date?: string,
  ) {
    return this.familyService.getDailySummary(ctx, studentId, date);
  }

  @Post('feed/photos')
  @HttpCode(HttpStatus.CREATED)
  postPhoto(
    @Tenant() ctx: TenantContext,
    @Body(new ZodValidationPipe(ParentPhotoSchema))
    body: ReturnType<typeof ParentPhotoSchema.parse>,
  ) {
    return this.familyService.postParentPhoto(ctx, body);
  }

  @Delete('feed/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteFeedPost(@Tenant() ctx: TenantContext, @Param('id') id: string) {
    await this.familyService.deleteOwnFeedPost(ctx, id);
  }

  @Post('incidents/:id/acknowledge')
  @HttpCode(HttpStatus.OK)
  acknowledgeIncident(@Tenant() ctx: TenantContext, @Param('id') id: string) {
    return this.familyService.acknowledgeIncident(ctx, id);
  }

  @Get('gallery')
  gallery(@Tenant() ctx: TenantContext) {
    return this.familyService.getGallery(ctx);
  }

  @Post('gallery/:id/favorite')
  @HttpCode(HttpStatus.OK)
  favorite(@Tenant() ctx: TenantContext, @Param('id') id: string) {
    return this.familyService.toggleGalleryFavorite(ctx, id);
  }

  @Get('gallery/:id/download')
  download(@Tenant() ctx: TenantContext, @Param('id') id: string) {
    return this.familyService.getGalleryDownloadUrl(ctx, id);
  }

  @Post('gallery/:id/report')
  @HttpCode(HttpStatus.CREATED)
  report(
    @Tenant() ctx: TenantContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(ReportMediaSchema))
    body: ReturnType<typeof ReportMediaSchema.parse>,
  ) {
    return this.familyService.reportGalleryItem(ctx, id, body.reason);
  }

  @Get('billing/summary')
  billingSummary(@Tenant() ctx: TenantContext) {
    return this.familyService.getBillingSummary(ctx);
  }

  @Get('billing/invoices')
  invoices(@Tenant() ctx: TenantContext) {
    return this.familyService.listFamilyInvoices(ctx);
  }

  @Get('billing/invoices/:id')
  invoiceDetail(@Tenant() ctx: TenantContext, @Param('id') id: string) {
    return this.familyService.getFamilyInvoiceDetail(ctx, id);
  }

  @Post('billing/invoices/:id/pay')
  @HttpCode(HttpStatus.OK)
  payInvoice(
    @Tenant() ctx: TenantContext,
    @Param('id') id: string,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body(new ZodValidationPipe(PayInvoiceSchema)) body: ReturnType<typeof PayInvoiceSchema.parse>,
  ) {
    return this.familyService.payFamilyInvoice(ctx, id, idempotencyKey, body);
  }

  @Get('billing/gateway')
  billingGateway(@Tenant() ctx: TenantContext) {
    return this.familyService.getActiveGateway(ctx);
  }

  @Post('billing/invoices/:id/payment/order')
  @HttpCode(HttpStatus.CREATED)
  createPaymentOrder(
    @Tenant() ctx: TenantContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(CreateRazorpayOrderSchema))
    body: ReturnType<typeof CreateRazorpayOrderSchema.parse>,
  ) {
    return this.familyService.createFamilyPaymentOrder(ctx, id, body.amount_minor, body.return_url);
  }

  @Post('billing/invoices/:id/payment/verify')
  @HttpCode(HttpStatus.OK)
  verifyPayment(
    @Tenant() ctx: TenantContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(VerifyPaymentSchema))
    body: ReturnType<typeof VerifyPaymentSchema.parse>,
  ) {
    return this.familyService.verifyFamilyPayment(ctx, id, body);
  }

  @Post('billing/invoices/:id/razorpay/order')
  @HttpCode(HttpStatus.CREATED)
  createRazorpayOrder(
    @Tenant() ctx: TenantContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(CreateRazorpayOrderSchema))
    body: ReturnType<typeof CreateRazorpayOrderSchema.parse>,
  ) {
    return this.familyService.createFamilyRazorpayOrder(ctx, id, body.amount_minor);
  }

  @Post('billing/invoices/:id/razorpay/verify')
  @HttpCode(HttpStatus.OK)
  verifyRazorpayPayment(
    @Tenant() ctx: TenantContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(VerifyRazorpayPaymentSchema))
    body: ReturnType<typeof VerifyRazorpayPaymentSchema.parse>,
  ) {
    return this.familyService.verifyFamilyRazorpayPayment(ctx, id, body);
  }

  @Post('billing/payment-methods')
  @HttpCode(HttpStatus.CREATED)
  attachPaymentMethod(
    @Tenant() ctx: TenantContext,
    @Body(new ZodValidationPipe(AttachPaymentMethodSchema))
    body: ReturnType<typeof AttachPaymentMethodSchema.parse>,
  ) {
    return this.familyService.attachPaymentMethod(ctx, body);
  }

  @Delete('billing/payment-methods/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async removePaymentMethod(@Tenant() ctx: TenantContext, @Param('id') id: string) {
    await this.familyService.removePaymentMethod(ctx, id);
  }

  @Post('billing/autopay')
  @HttpCode(HttpStatus.CREATED)
  enableAutopay(@Tenant() ctx: TenantContext) {
    return this.familyService.toggleAutopay(ctx, true);
  }

  @Delete('billing/autopay')
  @HttpCode(HttpStatus.NO_CONTENT)
  async cancelAutopay(@Tenant() ctx: TenantContext) {
    await this.familyService.toggleAutopay(ctx, false);
  }

  @Get('billing/receipts/:id')
  receipt(@Tenant() ctx: TenantContext, @Param('id') id: string) {
    return this.familyService.getReceipt(ctx, id);
  }

  @Get('billing/tax-statement')
  taxStatement(@Tenant() ctx: TenantContext, @Query('year') year?: string) {
    return this.familyService.getTaxStatement(ctx, year);
  }

  @Get('learning/week')
  learningWeek(@Tenant() ctx: TenantContext) {
    return this.familyService.getLearning(ctx, 'week');
  }

  @Get('learning/today')
  learningToday(@Tenant() ctx: TenantContext) {
    return this.familyService.getLearning(ctx, 'today');
  }

  @Get('menu')
  menu(@Tenant() ctx: TenantContext) {
    return this.familyService.getMenuWithAllergens(ctx);
  }

  @Get('schedule')
  classSchedule(@Tenant() ctx: TenantContext, @Query('studentId') studentId?: string) {
    return this.familyService.getClassSchedule(ctx, studentId);
  }

  @Get('threads')
  threads(@Tenant() ctx: TenantContext) {
    return this.familyService.listFamilyThreads(ctx);
  }

  @Get('threads/:id/messages')
  threadMessages(
    @Tenant() ctx: TenantContext,
    @Param('id') id: string,
    @Query('after') after?: string,
  ) {
    return this.familyService.getFamilyThreadMessages(ctx, id, after);
  }

  @Post('threads/:id/messages')
  @HttpCode(HttpStatus.CREATED)
  sendMessage(
    @Tenant() ctx: TenantContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(FamilySendMessageSchema))
    body: ReturnType<typeof FamilySendMessageSchema.parse>,
  ) {
    return this.familyService.sendFamilyMessage(ctx, id, body);
  }

  @Post('threads/:id/read')
  @HttpCode(HttpStatus.OK)
  markRead(@Tenant() ctx: TenantContext, @Param('id') id: string) {
    return this.familyService.markThreadRead(ctx, id);
  }

  @Delete('messages/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteMessage(@Tenant() ctx: TenantContext, @Param('id') id: string) {
    await this.familyService.deleteOwnMessage(ctx, id);
  }

  @Put('messages/:id/reaction')
  @HttpCode(HttpStatus.OK)
  setMessageReaction(
    @Tenant() ctx: TenantContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(FamilyReactionSchema))
    body: ReturnType<typeof FamilyReactionSchema.parse>,
  ) {
    return this.familyService.setMessageReaction(ctx, id, body.emoji);
  }

  @Delete('messages/:id/reaction')
  @HttpCode(HttpStatus.NO_CONTENT)
  async removeMessageReaction(@Tenant() ctx: TenantContext, @Param('id') id: string) {
    await this.familyService.removeMessageReaction(ctx, id);
  }

  @Get('achievements')
  achievements(@Tenant() ctx: TenantContext) {
    return this.familyService.getAchievements(ctx);
  }

  @Get('achievements/:id/certificate')
  certificate(@Tenant() ctx: TenantContext, @Param('id') id: string) {
    return this.familyService.getAchievementCertificate(ctx, id);
  }

  @Get('students/:id/allergies')
  getAllergies(@Tenant() ctx: TenantContext, @Param('id') id: string) {
    return this.familyService.getAllergies(ctx, id);
  }

  @Put('students/:id/allergies')
  updateAllergies(
    @Tenant() ctx: TenantContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(UpdateAllergiesSchema))
    body: ReturnType<typeof UpdateAllergiesSchema.parse>,
  ) {
    return this.familyService.updateAllergies(ctx, id, body);
  }

  @Get('students/:id/immunizations')
  listImmunizations(@Tenant() ctx: TenantContext, @Param('id') id: string) {
    return this.familyService.listImmunizations(ctx, id);
  }

  @Post('students/:id/immunizations')
  @HttpCode(HttpStatus.CREATED)
  addImmunization(
    @Tenant() ctx: TenantContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(CreateImmunizationSchema))
    body: ReturnType<typeof CreateImmunizationSchema.parse>,
  ) {
    return this.familyService.addImmunization(ctx, id, body);
  }

  @Get('students/:id/pickups')
  listPickups(@Tenant() ctx: TenantContext, @Param('id') id: string) {
    return this.familyService.listPickups(ctx, id);
  }

  @Post('students/:id/pickups')
  @HttpCode(HttpStatus.CREATED)
  addPickup(
    @Tenant() ctx: TenantContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(CreatePickupSchema))
    body: ReturnType<typeof CreatePickupSchema.parse>,
  ) {
    return this.familyService.addPickup(ctx, id, body);
  }

  @Delete('students/:id/pickups/:pickupId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async removePickup(
    @Tenant() ctx: TenantContext,
    @Param('id') id: string,
    @Param('pickupId') pickupId: string,
  ) {
    await this.familyService.removePickup(ctx, id, pickupId);
  }

  @Post('students/:id/pickups/one-time')
  @HttpCode(HttpStatus.CREATED)
  oneTimePickup(
    @Tenant() ctx: TenantContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(OneTimePickupSchema))
    body: ReturnType<typeof OneTimePickupSchema.parse>,
  ) {
    return this.familyService.addOneTimePickup(ctx, id, body);
  }

  @Post('absences')
  @HttpCode(HttpStatus.CREATED)
  reportAbsence(
    @Tenant() ctx: TenantContext,
    @Body(new ZodValidationPipe(FamilyAbsenceSchema))
    body: ReturnType<typeof FamilyAbsenceSchema.parse>,
  ) {
    return this.familyService.reportAbsence(ctx, body);
  }

  @Get('students/:id/checkin-code')
  checkinCode(@Tenant() ctx: TenantContext, @Param('id') id: string) {
    return this.familyService.getCheckinCode(ctx, id);
  }

  @Get('forms')
  forms(@Tenant() ctx: TenantContext) {
    return this.familyService.listForms(ctx);
  }

  @Post('forms/:id/submit')
  @HttpCode(HttpStatus.CREATED)
  submitForm(
    @Tenant() ctx: TenantContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(SubmitFormSchema)) body: ReturnType<typeof SubmitFormSchema.parse>,
  ) {
    return this.familyService.submitForm(ctx, id, body);
  }

  @Get('links')
  links(@Tenant() ctx: TenantContext) {
    return this.familyService.listLinks(ctx);
  }

  @Post('link-student')
  @HttpCode(HttpStatus.CREATED)
  linkStudent(
    @Tenant() ctx: TenantContext,
    @Body(
      new ZodValidationPipe(
        z.object({
          student_code: z.string().min(3),
          relation: z.enum(['FATHER', 'MOTHER', 'GUARDIAN']).default('GUARDIAN'),
        }),
      ),
    )
    body: { student_code: string; relation: 'FATHER' | 'MOTHER' | 'GUARDIAN' },
  ) {
    return this.familyService.requestStudentLink(ctx, body);
  }
}
