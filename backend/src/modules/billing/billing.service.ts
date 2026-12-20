import { createHash } from 'node:crypto';
import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import { InvoiceStatus, LedgerEntryType } from '@prisma/client';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { AuditService } from '../../common/audit/audit.service';
import { ApiException } from '../../common/errors/api-error';
import { TenantContext } from '../../common/middleware/tenant-context.middleware';
import {
  invoiceCreatedEvent,
  invoiceOverdueEvent,
  paymentReceivedEvent,
  refFromSerialized,
} from '../../common/notifications/billing-notifications';
import { NotificationPublisherService } from '../../common/notifications/notification-publisher.service';
import { RedisService } from '../../common/redis/redis.service';
import { PrismaService } from '../../prisma/prisma.service';
import { GatewayConfigService } from './gateway-config.service';
import { RealtimeService } from '../realtime/realtime.module';

@Injectable()
export class BillingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly redis: RedisService,
    private readonly realtime: RealtimeService,
    private readonly gateways: GatewayConfigService,
    @Optional() private readonly notifier?: NotificationPublisherService,
  ) {}

  /** Publishes after the DB transaction has committed; never throws. */
  private notifySettlement(result: {
    payment_id: string;
    amount_minor: number;
    invoice: ReturnType<BillingService['serializeInvoice']>;
  }) {
    if (!this.notifier) return;
    void this.notifier.publish(
      paymentReceivedEvent(
        refFromSerialized(result.invoice),
        result.payment_id,
        result.amount_minor,
        result.invoice.status === InvoiceStatus.PAID,
      ),
    );
  }

  async createPlan(
    ctx: TenantContext,
    input: { name: string; frequency: string; amount_minor: number; currency: string },
  ) {
    if (!ctx.branchId) {
      throw new ApiException(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', 'Branch context required.');
    }
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const plan = await tx.tuitionPlan.create({
        data: {
          organizationId: ctx.orgId,
          branchId: ctx.branchId!,
          name: input.name,
          frequency: input.frequency,
          amountMinor: BigInt(input.amount_minor),
          currency: input.currency,
        },
      });
      return {
        ...plan,
        amount_minor: Number(plan.amountMinor),
        amountMinor: undefined,
      };
    });
  }

  async importRates(ctx: TenantContext, csv: string, dryRun: boolean) {
    const lines = csv
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const parsed: Array<{ name: string; frequency: string; amount_minor: number; currency: string }> =
      [];

    for (const line of lines.slice(1)) {
      const [name, frequency, amountStr, currency] = line.split(',').map((s) => s.trim());
      if (!name || !amountStr) continue;
      parsed.push({
        name,
        frequency: frequency || 'MONTHLY',
        amount_minor: Number(amountStr) || 0,
        currency: currency || 'INR',
      });
    }

    if (dryRun) {
      return { dry_run: true, valid_rows: parsed.length, preview: parsed };
    }

    const created = [];
    for (const row of parsed) {
      created.push(await this.createPlan(ctx, row));
    }
    return { dry_run: false, imported_count: created.length, plans: created };
  }

  async createCharge(
    ctx: TenantContext,
    idempotencyKey: string | undefined,
    input: {
      student_id: string;
      payer_id: string;
      description: string;
      amount_minor: number;
      currency: string;
      due_date?: string;
    },
  ) {
    if (!idempotencyKey) {
      throw new ApiException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        'Idempotency-Key header is required.',
      );
    }

    const cacheKey = `idem:charge:${ctx.orgId}:${idempotencyKey}`;
    const cached = await this.redis.get(cacheKey);
    if (cached) {
      return JSON.parse(cached);
    }

    if (!ctx.branchId) {
      throw new ApiException(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', 'Branch context required.');
    }

    const result = await this.prisma.withTenantContext(ctx, async (tx) => {
      const dueDate = input.due_date ? new Date(input.due_date) : new Date();
      const invoice = await tx.invoice.create({
        data: {
          organizationId: ctx.orgId,
          branchId: ctx.branchId!,
          studentId: input.student_id,
          status: InvoiceStatus.ISSUED,
          totalMinor: BigInt(input.amount_minor),
          currency: input.currency,
          dueDate,
          lines: {
            create: {
              description: input.description,
              amountMinor: BigInt(input.amount_minor),
            },
          },
        },
        include: { lines: true },
      });

      const ledger = await tx.ledgerEntry.create({
        data: {
          organizationId: ctx.orgId,
          branchId: ctx.branchId!,
          invoiceId: invoice.id,
          payerId: input.payer_id,
          entryType: LedgerEntryType.DEBIT,
          amountMinor: BigInt(input.amount_minor),
          currency: input.currency,
          reason: input.description,
        },
      });

      await this.audit.logTx(tx, ctx, {
        entityType: 'invoice',
        entityId: invoice.id,
        action: 'LEDGER_DEBIT_POSTED',
        afterState: { amount_minor: input.amount_minor, payer_id: input.payer_id },
      });

      this.realtime.emit('invoice.updated', ctx.orgId, ctx.branchId, {
        invoice_id: invoice.id,
        status: invoice.status,
      });

      return {
        invoice: this.serializeInvoice(invoice),
        ledger_entry_id: ledger.id,
      };
    });

    await this.redis.set(cacheKey, JSON.stringify(result), 86400);
    if (this.notifier) {
      void this.notifier.publish(
        invoiceCreatedEvent(
          refFromSerialized(result.invoice),
          input.description,
          result.invoice.due_date,
        ),
      );
    }
    return result;
  }

  async createAttendanceCharge(
    ctx: TenantContext,
    idempotencyKey: string | undefined,
    input: {
      student_id: string;
      payer_id: string;
      overtime_minutes: number;
      rate_per_minute_minor: number;
      currency: string;
    },
  ) {
    const amountMinor = input.overtime_minutes * input.rate_per_minute_minor;
    return this.createCharge(ctx, idempotencyKey ?? `att-${input.student_id}-${Date.now()}`, {
      student_id: input.student_id,
      payer_id: input.payer_id,
      description: `Overtime pickup (${input.overtime_minutes} mins)`,
      amount_minor: amountMinor,
      currency: input.currency,
    });
  }

  async applyLateFee(
    ctx: TenantContext,
    input: { invoice_id: string; amount_minor: number; reason: string },
  ) {
    const outcome = await this.prisma.withTenantContext(ctx, async (tx) => {
      const invoice = await tx.invoice.findFirst({
        where: { id: input.invoice_id, organizationId: ctx.orgId },
      });
      if (!invoice) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Invoice not found.');
      }

      const newTotal = invoice.totalMinor + BigInt(input.amount_minor);
      const updated = await tx.invoice.update({
        where: { id: invoice.id },
        data: {
          totalMinor: newTotal,
          status: InvoiceStatus.OVERDUE,
          lines: {
            create: {
              description: input.reason,
              amountMinor: BigInt(input.amount_minor),
            },
          },
        },
        include: { lines: true },
      });

      const primaryGuardian = await tx.guardianship.findFirst({
        where: { studentId: invoice.studentId, isPrimary: true },
      });

      await tx.ledgerEntry.create({
        data: {
          organizationId: ctx.orgId,
          branchId: invoice.branchId,
          invoiceId: invoice.id,
          payerId: primaryGuardian?.guardianId ?? ctx.userId,
          entryType: LedgerEntryType.DEBIT,
          amountMinor: BigInt(input.amount_minor),
          currency: invoice.currency,
          reason: input.reason,
        },
      });

      await this.audit.logTx(tx, ctx, {
        entityType: 'invoice',
        entityId: invoice.id,
        action: 'LATE_FEE_APPLIED',
        afterState: { added_minor: input.amount_minor, total_minor: Number(newTotal) },
      });

      return this.serializeInvoice(updated);
    });
    if (this.notifier) {
      void this.notifier.publish(invoiceOverdueEvent(refFromSerialized(outcome), input.reason));
    }
    return outcome;
  }

  async listInvoices(ctx: TenantContext, page = 1, pageSize = 25) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const where = {
        organizationId: ctx.orgId,
        ...(ctx.branchId ? { branchId: ctx.branchId } : {}),
      };

      const [items, total] = await Promise.all([
        tx.invoice.findMany({
          where,
          include: { lines: true, payments: true },
          orderBy: { createdAt: 'desc' },
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
        tx.invoice.count({ where }),
      ]);

      return {
        items: items.map((inv) => this.serializeInvoice(inv)),
        total,
        page,
        page_size: pageSize,
      };
    });
  }

  async runAutopay(ctx: TenantContext, input: { invoice_id?: string; trigger_now: boolean }) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const invoices = await tx.invoice.findMany({
        where: {
          organizationId: ctx.orgId,
          ...(ctx.branchId ? { branchId: ctx.branchId } : {}),
          ...(input.invoice_id ? { id: input.invoice_id } : {}),
          status: { in: [InvoiceStatus.ISSUED, InvoiceStatus.OVERDUE] },
        },
      });

      const attempts = [];
      for (const inv of invoices) {
        if (!input.trigger_now) continue;
        const attempt = await tx.autopayAttempt.create({
          data: {
            invoiceId: inv.id,
            attemptNumber: 1,
            status: 'SCHEDULED',
          },
        });
        attempts.push(attempt);
      }

      return {
        queued_count: attempts.length,
        attempts,
      };
    });
  }

  async exportReport(ctx: TenantContext, type: 'tax' | 'settlement') {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const payments = await tx.payment.findMany({
        where: {
          organizationId: ctx.orgId,
          ...(ctx.branchId ? { branchId: ctx.branchId } : {}),
          status: 'SETTLED',
        },
        orderBy: { createdAt: 'desc' },
      });

      const totalMinor = payments.reduce((sum, p) => sum + Number(p.amountMinor), 0);
      return {
        report_type: type,
        generated_at: new Date().toISOString(),
        payment_count: payments.length,
        total_minor: totalMinor,
      };
    });
  }

  async collectInvoice(
    ctx: TenantContext,
    invoiceId: string,
    input: { amount_minor?: number; method?: string },
  ) {
    const outcome = await this.prisma.withTenantContext(ctx, async (tx) => {
      const invoice = await tx.invoice.findFirst({
        where: {
          id: invoiceId,
          organizationId: ctx.orgId,
          ...(ctx.branchId ? { branchId: ctx.branchId } : {}),
        },
        include: { payments: true },
      });
      if (!invoice) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Invoice not found.');
      }

      const paidSoFar = invoice.payments
        .filter((p) => p.status === 'SETTLED')
        .reduce((sum, p) => sum + Number(p.amountMinor), 0);
      const remaining = Math.max(0, Number(invoice.totalMinor) - paidSoFar);
      const payMinor = BigInt(input.amount_minor ?? (remaining > 0 ? remaining : Number(invoice.totalMinor)));

      const methodTag = (input.method || 'CASH').toUpperCase();
      const payment = await tx.payment.create({
        data: {
          organizationId: ctx.orgId,
          branchId: invoice.branchId,
          invoiceId: invoice.id,
          payerId: ctx.userId,
          amountMinor: payMinor,
          providerRef: `manual_${methodTag}_${randomUUID().slice(0, 8)}`,
          status: 'SETTLED',
        },
      });

      const nextStatus =
        paidSoFar + Number(payMinor) >= Number(invoice.totalMinor)
          ? InvoiceStatus.PAID
          : InvoiceStatus.PARTIALLY_PAID;

      const updated = await tx.invoice.update({
        where: { id: invoice.id },
        data: { status: nextStatus },
        include: { lines: true, payments: true },
      });

      await tx.ledgerEntry.create({
        data: {
          organizationId: ctx.orgId,
          branchId: invoice.branchId,
          invoiceId: invoice.id,
          payerId: ctx.userId,
          entryType: LedgerEntryType.CREDIT,
          amountMinor: payMinor,
          currency: invoice.currency,
          reason: `Admin fee collection (${methodTag})`,
        },
      });

      await this.audit.logTx(tx, ctx, {
        entityType: 'invoice',
        entityId: invoice.id,
        action: 'INVOICE_COLLECTED',
        afterState: { payment_id: payment.id, method: methodTag, amount_minor: Number(payMinor) },
      });

      this.realtime.emit('invoice.updated', ctx.orgId, invoice.branchId, {
        invoice_id: invoice.id,
        status: updated.status,
      });

      return {
        payment_id: payment.id,
        status: payment.status,
        amount_minor: Number(payment.amountMinor),
        invoice: this.serializeInvoice(updated),
      };
    });
    this.notifySettlement(outcome);
    return outcome;
  }

  getActiveGateway(ctx: TenantContext): Promise<'cashfree' | 'razorpay' | 'payu' | null> {
    return this.gateways.activeFor(ctx);
  }

  private notConfigured(): ApiException {
    return new ApiException(
      HttpStatus.BAD_REQUEST,
      'VALIDATION_ERROR',
      'Online payments are not set up for this school yet. Please contact the school.',
    );
  }

  private async getCashfreeConfig(
    ctx: TenantContext,
  ): Promise<{ appId: string; secretKey: string; mode: 'sandbox' | 'production'; baseUrl: string }> {
    const cf = await this.gateways.cashfreeFor(ctx);
    if (!cf) {
      throw new ApiException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        'Online payments are not set up for this school yet. Please contact the school.',
      );
    }
    return cf;
  }

  async createPaymentOrder(
    ctx: TenantContext,
    invoiceId: string,
    amountMinor?: number,
    returnUrl?: string,
  ) {
    const gateway = await this.getActiveGateway(ctx);
    if (!gateway) throw this.notConfigured();
    if (gateway === 'payu') {
      return this.createPayuOrder(ctx, invoiceId, amountMinor, returnUrl);
    }
    if (gateway === 'cashfree') {
      return this.createCashfreeOrder(ctx, invoiceId, amountMinor);
    }
    const rzp = await this.createRazorpayOrder(ctx, invoiceId, amountMinor);
    return { gateway: 'razorpay' as const, ...rzp };
  }

  async verifyPayment(
    ctx: TenantContext,
    invoiceId: string,
    input: {
      gateway?: 'cashfree' | 'razorpay' | 'payu';
      txnid?: string;
      order_id?: string;
      razorpay_order_id?: string;
      razorpay_payment_id?: string;
      razorpay_signature?: string;
      amount_minor?: number;
    },
  ) {
    const gateway = input.gateway ?? (await this.getActiveGateway(ctx));
    if (!gateway) throw this.notConfigured();
    if (gateway === 'payu') {
      if (!input.txnid) {
        throw new ApiException(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', 'txnid is required.');
      }
      return this.verifyPayuPayment(ctx, invoiceId, input.txnid);
    }
    if (gateway === 'cashfree') {
      if (!input.order_id) {
        throw new ApiException(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', 'order_id is required.');
      }
      return this.verifyCashfreePayment(ctx, invoiceId, input.order_id, input.amount_minor);
    }
    if (!input.razorpay_order_id || !input.razorpay_payment_id || !input.razorpay_signature) {
      throw new ApiException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        'Razorpay payment verification fields are required.',
      );
    }
    return this.verifyRazorpayPayment(ctx, invoiceId, {
      razorpay_order_id: input.razorpay_order_id,
      razorpay_payment_id: input.razorpay_payment_id,
      razorpay_signature: input.razorpay_signature,
      amount_minor: input.amount_minor,
    });
  }

  /**
   * PayU hosted checkout: we sign the request with the school's own merchant key + salt and the
   * browser posts the returned fields to PayU. Money goes straight to the school's PayU account.
   */
  async createPayuOrder(
    ctx: TenantContext,
    invoiceId: string,
    amountMinor?: number,
    returnUrl?: string,
  ) {
    const pu = await this.gateways.payuFor(ctx);
    if (!pu) throw this.notConfigured();
    if (!returnUrl) {
      throw new ApiException(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', 'return_url is required for PayU.');
    }
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const [invoice, payer] = await Promise.all([
        tx.invoice.findFirst({
          where: { id: invoiceId, organizationId: ctx.orgId },
          include: { payments: true },
        }),
        tx.user.findUnique({
          where: { id: ctx.userId },
          select: { fullName: true, email: true, phone: true },
        }),
      ]);
      if (!invoice) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Invoice not found.');
      }
      const paidSoFar = invoice.payments
        .filter((p) => p.status === 'SETTLED')
        .reduce((sum, p) => sum + Number(p.amountMinor), 0);
      const remaining = Math.max(0, Number(invoice.totalMinor) - paidSoFar);
      const orderAmountMinor = amountMinor ?? (remaining > 0 ? remaining : Number(invoice.totalMinor));
      if (orderAmountMinor < 100) {
        throw new ApiException(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', 'Minimum payment amount is ₹1.');
      }

      const txnid = `pu${invoice.id.replace(/-/g, '').slice(0, 12)}${Date.now().toString(36)}`;
      const amount = (orderAmountMinor / 100).toFixed(2);
      const productinfo = 'School fee payment';
      const firstname = (payer?.fullName || 'Parent').replace(/[^\w\s.-]/g, '').slice(0, 60) || 'Parent';
      const email = payer?.email || 'parent@xorbay.com';
      const phone = (payer?.phone || '').replace(/\D/g, '').slice(-10) || '9999999999';
      const udf1 = invoice.id;
      // sha512(key|txnid|amount|productinfo|firstname|email|udf1|udf2|udf3|udf4|udf5||||||salt)
      const hash = createHash('sha512')
        .update(
          `${pu.merchantKey}|${txnid}|${amount}|${productinfo}|${firstname}|${email}|${udf1}||||||||||${pu.salt}`,
        )
        .digest('hex');

      return {
        gateway: 'payu' as const,
        action_url: pu.paymentUrl,
        txnid,
        order_id: txnid,
        amount_minor: orderAmountMinor,
        currency: invoice.currency || 'INR',
        invoice_id: invoice.id,
        fields: {
          key: pu.merchantKey,
          txnid,
          amount,
          productinfo,
          firstname,
          email,
          phone,
          surl: returnUrl,
          furl: returnUrl,
          udf1,
          hash,
        },
      };
    });
  }

  /** Confirms the payment with PayU server-to-server (never trusts what the browser says). */
  async verifyPayuPayment(ctx: TenantContext, invoiceId: string, txnid: string) {
    const pu = await this.gateways.payuFor(ctx);
    if (!pu) throw this.notConfigured();
    const command = 'verify_payment';
    const hash = createHash('sha512').update(`${pu.merchantKey}|${command}|${txnid}|${pu.salt}`).digest('hex');
    const res = await fetch(pu.apiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ key: pu.merchantKey, command, var1: txnid, hash }).toString(),
    });
    const body = (await res.json().catch(() => ({}))) as {
      status?: number;
      msg?: string;
      transaction_details?: Record<
        string,
        { status?: string; amt?: string; udf1?: string; mihpayid?: string }
      >;
    };
    const txn = body.transaction_details?.[txnid];
    if (!res.ok || !txn) {
      throw new ApiException(
        HttpStatus.BAD_GATEWAY,
        'INTERNAL_ERROR',
        body.msg || 'Unable to verify the PayU payment.',
      );
    }
    if (txn.status !== 'success') {
      throw new ApiException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        `Payment not completed (status: ${txn.status ?? 'unknown'}).`,
      );
    }
    if (txn.udf1 && txn.udf1 !== invoiceId) {
      throw new ApiException(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', 'Payment does not belong to this invoice.');
    }
    const paidMinor = Math.round(Number(txn.amt ?? 0) * 100);
    return this.settleOnlinePayment(ctx, invoiceId, txnid, paidMinor, 'PayU', 'PAYU_PAYMENT_VERIFIED');
  }

  /** Records a confirmed gateway payment against an invoice (idempotent per provider reference). */
  private async settleOnlinePayment(
    ctx: TenantContext,
    invoiceId: string,
    providerRef: string,
    amountMinor: number,
    label: string,
    auditAction: string,
  ) {
    const outcome = await this.prisma.withTenantContext(ctx, async (tx) => {
      const invoice = await tx.invoice.findFirst({
        where: { id: invoiceId, organizationId: ctx.orgId },
        include: { payments: true },
      });
      if (!invoice) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Invoice not found.');
      }
      const existing = invoice.payments.find((p) => p.providerRef === providerRef);
      if (existing) {
        return {
          payment_id: existing.id,
          status: existing.status,
          amount_minor: Number(existing.amountMinor),
          invoice: this.serializeInvoice(invoice),
        };
      }
      const paidSoFar = invoice.payments
        .filter((p) => p.status === 'SETTLED')
        .reduce((sum, p) => sum + Number(p.amountMinor), 0);
      const payMinor = BigInt(amountMinor);
      const payment = await tx.payment.create({
        data: {
          organizationId: ctx.orgId,
          branchId: invoice.branchId,
          invoiceId: invoice.id,
          payerId: ctx.userId,
          amountMinor: payMinor,
          providerRef,
          status: 'SETTLED',
        },
      });
      const nextStatus =
        paidSoFar + Number(payMinor) >= Number(invoice.totalMinor)
          ? InvoiceStatus.PAID
          : InvoiceStatus.PARTIALLY_PAID;
      const updated = await tx.invoice.update({
        where: { id: invoice.id },
        data: { status: nextStatus },
        include: { lines: true, payments: true },
      });
      await tx.ledgerEntry.create({
        data: {
          organizationId: ctx.orgId,
          branchId: invoice.branchId,
          invoiceId: invoice.id,
          payerId: ctx.userId,
          entryType: LedgerEntryType.CREDIT,
          amountMinor: payMinor,
          currency: invoice.currency,
          reason: `${label} payment (${providerRef})`,
        },
      });
      await this.audit.logTx(tx, ctx, {
        entityType: 'invoice',
        entityId: invoice.id,
        action: auditAction,
        afterState: { payment_id: payment.id, order_id: providerRef, amount_minor: Number(payMinor) },
      });
      this.realtime.emit('invoice.updated', ctx.orgId, invoice.branchId, {
        invoice_id: invoice.id,
        status: updated.status,
      });
      return {
        payment_id: payment.id,
        status: payment.status,
        amount_minor: Number(payment.amountMinor),
        invoice_status: updated.status,
        invoice: this.serializeInvoice(updated),
      };
    });
    this.notifySettlement(outcome);
    return outcome;
  }

  async createCashfreeOrder(ctx: TenantContext, invoiceId: string, amountMinor?: number) {
    const cf = await this.getCashfreeConfig(ctx);
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const [invoice, payer] = await Promise.all([
        tx.invoice.findFirst({
          where: { id: invoiceId, organizationId: ctx.orgId },
          include: { payments: true },
        }),
        tx.user.findUnique({
          where: { id: ctx.userId },
          select: { fullName: true, email: true, phone: true },
        }),
      ]);
      if (!invoice) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Invoice not found.');
      }

      const paidSoFar = invoice.payments
        .filter((p) => p.status === 'SETTLED')
        .reduce((sum, p) => sum + Number(p.amountMinor), 0);
      const remaining = Math.max(0, Number(invoice.totalMinor) - paidSoFar);
      const orderAmountMinor = amountMinor ?? (remaining > 0 ? remaining : Number(invoice.totalMinor));
      if (orderAmountMinor < 100) {
        throw new ApiException(
          HttpStatus.BAD_REQUEST,
          'VALIDATION_ERROR',
          'Minimum payment amount is ₹1.',
        );
      }

      const cleanPhone = (payer?.phone || '').replace(/\D/g, '').slice(-10) || '9999999999';
      const orderId = `cf_${invoice.id.replace(/-/g, '').slice(0, 12)}_${Date.now().toString(36)}`;

      const res = await fetch(`${cf.baseUrl}/orders`, {
        method: 'POST',
        headers: {
          'x-client-id': cf.appId,
          'x-client-secret': cf.secretKey,
          'x-api-version': '2023-08-01',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          order_id: orderId,
          order_amount: Number((orderAmountMinor / 100).toFixed(2)),
          order_currency: invoice.currency || 'INR',
          customer_details: {
            customer_id: ctx.userId,
            customer_name: payer?.fullName || 'Parent',
            customer_email: payer?.email || 'parent@xorbay.com',
            customer_phone: cleanPhone,
          },
          order_note: `Fee payment for invoice ${invoice.id}`,
        }),
      });

      const body = (await res.json()) as {
        order_id?: string;
        payment_session_id?: string;
        message?: string;
      };
      if (!res.ok || !body.payment_session_id || !body.order_id) {
        throw new ApiException(
          HttpStatus.BAD_GATEWAY,
          'INTERNAL_ERROR',
          body.message || 'Failed to create Cashfree order.',
        );
      }

      return {
        gateway: 'cashfree' as const,
        mode: cf.mode,
        order_id: body.order_id,
        payment_session_id: body.payment_session_id,
        amount_minor: orderAmountMinor,
        currency: invoice.currency || 'INR',
        invoice_id: invoice.id,
      };
    });
  }

  async verifyCashfreePayment(
    ctx: TenantContext,
    invoiceId: string,
    orderId: string,
    amountMinor?: number,
  ) {
    const cf = await this.getCashfreeConfig(ctx);
    const res = await fetch(`${cf.baseUrl}/orders/${encodeURIComponent(orderId)}`, {
      method: 'GET',
      headers: {
        'x-client-id': cf.appId,
        'x-client-secret': cf.secretKey,
        'x-api-version': '2023-08-01',
      },
    });
    const orderData = (await res.json()) as {
      order_status?: string;
      order_amount?: number;
      message?: string;
    };
    if (!res.ok) {
      throw new ApiException(
        HttpStatus.BAD_GATEWAY,
        'INTERNAL_ERROR',
        orderData.message || 'Unable to verify Cashfree order.',
      );
    }
    if (orderData.order_status !== 'PAID') {
      throw new ApiException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        `Payment not completed (status: ${orderData.order_status ?? 'UNKNOWN'}).`,
      );
    }

    const outcome = await this.prisma.withTenantContext(ctx, async (tx) => {
      const invoice = await tx.invoice.findFirst({
        where: { id: invoiceId, organizationId: ctx.orgId },
        include: { payments: true },
      });
      if (!invoice) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Invoice not found.');
      }

      const existing = invoice.payments.find((p) => p.providerRef === orderId);
      if (existing) {
        return {
          payment_id: existing.id,
          status: existing.status,
          amount_minor: Number(existing.amountMinor),
          invoice: this.serializeInvoice(invoice),
        };
      }

      const paidSoFar = invoice.payments
        .filter((p) => p.status === 'SETTLED')
        .reduce((sum, p) => sum + Number(p.amountMinor), 0);
      const remaining = Math.max(0, Number(invoice.totalMinor) - paidSoFar);
      const cfAmountMinor = orderData.order_amount
        ? Math.round(Number(orderData.order_amount) * 100)
        : undefined;
      const payMinor = BigInt(
        amountMinor ?? cfAmountMinor ?? (remaining > 0 ? remaining : Number(invoice.totalMinor)),
      );

      const payment = await tx.payment.create({
        data: {
          organizationId: ctx.orgId,
          branchId: invoice.branchId,
          invoiceId: invoice.id,
          payerId: ctx.userId,
          amountMinor: payMinor,
          providerRef: orderId,
          status: 'SETTLED',
        },
      });

      const nextStatus =
        paidSoFar + Number(payMinor) >= Number(invoice.totalMinor)
          ? InvoiceStatus.PAID
          : InvoiceStatus.PARTIALLY_PAID;

      const updated = await tx.invoice.update({
        where: { id: invoice.id },
        data: { status: nextStatus },
        include: { lines: true, payments: true },
      });

      await tx.ledgerEntry.create({
        data: {
          organizationId: ctx.orgId,
          branchId: invoice.branchId,
          invoiceId: invoice.id,
          payerId: ctx.userId,
          entryType: LedgerEntryType.CREDIT,
          amountMinor: payMinor,
          currency: invoice.currency,
          reason: `Cashfree payment (${orderId})`,
        },
      });

      await this.audit.logTx(tx, ctx, {
        entityType: 'invoice',
        entityId: invoice.id,
        action: 'CASHFREE_PAYMENT_VERIFIED',
        afterState: { payment_id: payment.id, order_id: orderId, amount_minor: Number(payMinor) },
      });

      this.realtime.emit('invoice.updated', ctx.orgId, invoice.branchId, {
        invoice_id: invoice.id,
        status: updated.status,
      });

      return {
        payment_id: payment.id,
        status: payment.status,
        amount_minor: Number(payment.amountMinor),
        invoice_status: updated.status,
        invoice: this.serializeInvoice(updated),
      };
    });
    this.notifySettlement(outcome);
    return outcome;
  }

  async createRazorpayOrder(ctx: TenantContext, invoiceId: string, amountMinor?: number) {
    const rz = await this.gateways.razorpayFor(ctx);
    if (!rz) {
      throw new ApiException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        'Online payments are not set up for this school yet. Please contact the school.',
      );
    }
    const { keyId, keySecret } = rz;

    return this.prisma.withTenantContext(ctx, async (tx) => {
      const invoice = await tx.invoice.findFirst({
        where: { id: invoiceId, organizationId: ctx.orgId },
        include: { payments: true },
      });
      if (!invoice) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Invoice not found.');
      }

      const paidSoFar = invoice.payments
        .filter((p) => p.status === 'SETTLED')
        .reduce((sum, p) => sum + Number(p.amountMinor), 0);
      const remaining = Math.max(0, Number(invoice.totalMinor) - paidSoFar);
      const orderAmountMinor = amountMinor ?? (remaining > 0 ? remaining : Number(invoice.totalMinor));
      if (orderAmountMinor < 100) {
        throw new ApiException(
          HttpStatus.BAD_REQUEST,
          'VALIDATION_ERROR',
          'Minimum Razorpay payment amount is ₹1.',
        );
      }

      const authHeader = `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`;
      const res = await fetch('https://api.razorpay.com/v1/orders', {
        method: 'POST',
        headers: {
          Authorization: authHeader,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          amount: orderAmountMinor,
          currency: invoice.currency || 'INR',
          receipt: `inv_${invoice.id.replace(/-/g, '').slice(0, 32)}`,
          notes: {
            invoice_id: invoice.id,
            student_id: invoice.studentId,
            organization_id: ctx.orgId,
          },
        }),
      });

      const body = (await res.json()) as { id?: string; error?: { description?: string } };
      if (!res.ok || !body.id) {
        throw new ApiException(
          HttpStatus.BAD_GATEWAY,
          'INTERNAL_ERROR',
          body.error?.description || 'Failed to create Razorpay order.',
        );
      }

      return {
        order_id: body.id,
        amount_minor: orderAmountMinor,
        currency: invoice.currency || 'INR',
        key_id: keyId,
        invoice_id: invoice.id,
      };
    });
  }

  async verifyRazorpayPayment(
    ctx: TenantContext,
    invoiceId: string,
    input: {
      razorpay_order_id: string;
      razorpay_payment_id: string;
      razorpay_signature: string;
      amount_minor?: number;
    },
  ) {
    const keySecret = (await this.gateways.razorpayFor(ctx))?.keySecret;
    if (!keySecret) {
      throw new ApiException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        'Online payments are not set up for this school yet. Please contact the school.',
      );
    }

    const expected = createHmac('sha256', keySecret)
      .update(`${input.razorpay_order_id}|${input.razorpay_payment_id}`)
      .digest('hex');

    const expectedBuf = Buffer.from(expected, 'utf8');
    const sigBuf = Buffer.from(input.razorpay_signature, 'utf8');
    if (expectedBuf.length !== sigBuf.length || !timingSafeEqual(expectedBuf, sigBuf)) {
      throw new ApiException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        'Invalid Razorpay payment signature.',
      );
    }

    const outcome = await this.prisma.withTenantContext(ctx, async (tx) => {
      const invoice = await tx.invoice.findFirst({
        where: { id: invoiceId, organizationId: ctx.orgId },
        include: { payments: true },
      });
      if (!invoice) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Invoice not found.');
      }

      const existing = invoice.payments.find((p) => p.providerRef === input.razorpay_payment_id);
      if (existing) {
        return {
          payment_id: existing.id,
          status: existing.status,
          amount_minor: Number(existing.amountMinor),
          invoice: this.serializeInvoice(invoice),
        };
      }

      const paidSoFar = invoice.payments
        .filter((p) => p.status === 'SETTLED')
        .reduce((sum, p) => sum + Number(p.amountMinor), 0);
      const remaining = Math.max(0, Number(invoice.totalMinor) - paidSoFar);
      const payMinor = BigInt(input.amount_minor ?? (remaining > 0 ? remaining : Number(invoice.totalMinor)));

      const payment = await tx.payment.create({
        data: {
          organizationId: ctx.orgId,
          branchId: invoice.branchId,
          invoiceId: invoice.id,
          payerId: ctx.userId,
          amountMinor: payMinor,
          providerRef: input.razorpay_payment_id,
          status: 'SETTLED',
        },
      });

      const nextStatus =
        paidSoFar + Number(payMinor) >= Number(invoice.totalMinor)
          ? InvoiceStatus.PAID
          : InvoiceStatus.PARTIALLY_PAID;

      const updated = await tx.invoice.update({
        where: { id: invoice.id },
        data: { status: nextStatus },
        include: { lines: true, payments: true },
      });

      await tx.ledgerEntry.create({
        data: {
          organizationId: ctx.orgId,
          branchId: invoice.branchId,
          invoiceId: invoice.id,
          payerId: ctx.userId,
          entryType: LedgerEntryType.CREDIT,
          amountMinor: payMinor,
          currency: invoice.currency,
          reason: `Razorpay payment (${input.razorpay_payment_id})`,
        },
      });

      await this.audit.logTx(tx, ctx, {
        entityType: 'invoice',
        entityId: invoice.id,
        action: 'RAZORPAY_PAYMENT_VERIFIED',
        afterState: {
          payment_id: payment.id,
          razorpay_order_id: input.razorpay_order_id,
          razorpay_payment_id: input.razorpay_payment_id,
          amount_minor: Number(payMinor),
        },
      });

      this.realtime.emit('invoice.updated', ctx.orgId, invoice.branchId, {
        invoice_id: invoice.id,
        status: updated.status,
      });

      return {
        payment_id: payment.id,
        status: payment.status,
        amount_minor: Number(payment.amountMinor),
        invoice_status: updated.status,
        invoice: this.serializeInvoice(updated),
      };
    });
    this.notifySettlement(outcome);
    return outcome;
  }

  serializeInvoice(inv: {
    id: string;
    organizationId: string;
    branchId: string;
    studentId: string;
    status: InvoiceStatus;
    totalMinor: bigint;
    currency: string;
    dueDate: Date;
    createdAt: Date;
    lines?: Array<{ id: string; description: string; amountMinor: bigint }>;
    payments?: Array<{ id: string; amountMinor: bigint; status: string; createdAt: Date; providerRef?: string | null }>;
  }) {
    const paidMinor = (inv.payments ?? [])
      .filter((p) => p.status === 'SETTLED')
      .reduce((sum, p) => sum + Number(p.amountMinor), 0);
    const totalMinor = Number(inv.totalMinor);
    const balanceMinor = inv.status === InvoiceStatus.PAID ? 0 : Math.max(0, totalMinor - paidMinor);

    return {
      id: inv.id,
      organization_id: inv.organizationId,
      branch_id: inv.branchId,
      student_id: inv.studentId,
      status: inv.status,
      total_minor: totalMinor,
      paid_minor: paidMinor,
      balance_minor: balanceMinor,
      currency: inv.currency,
      due_date: inv.dueDate.toISOString().slice(0, 10),
      created_at: inv.createdAt.toISOString(),
      ...(inv.lines
        ? {
            lines: inv.lines.map((l) => ({
              id: l.id,
              description: l.description,
              amount_minor: Number(l.amountMinor),
            })),
          }
        : {}),
      ...(inv.payments
        ? {
            payments: inv.payments.map((p) => ({
              id: p.id,
              amount_minor: Number(p.amountMinor),
              status: p.status,
              created_at: p.createdAt.toISOString(),
              // Offline = recorded by the school (cash/UPI/cheque…); otherwise paid through a gateway.
              mode: p.providerRef?.startsWith('manual_') ? 'OFFLINE' : 'ONLINE',
              method: p.providerRef?.startsWith('manual_') ? (p.providerRef.split('_')[1] ?? 'CASH') : 'ONLINE',
            })),
          }
        : {}),
    };
  }

  async generateMonthlyInvoices(
    ctx: TenantContext,
    input: {
      month: string;
      due_date?: string;
      student_id?: string;
      room_id?: string;
      custom_amount_minor?: number;
      description?: string;
    },
  ) {
    const [yrStr, moStr] = input.month.split('-');
    const year = Number(yrStr);
    const monthIdx = Number(moStr) - 1;
    const monthStart = new Date(Date.UTC(year, monthIdx, 1));
    const monthEnd = new Date(Date.UTC(year, monthIdx + 1, 0, 23, 59, 59));
    const dueDate = input.due_date
      ? new Date(input.due_date)
      : new Date(Date.UTC(year, monthIdx, 10));

    return this.prisma.withTenantContext(ctx, async (tx) => {
      const students = await tx.student.findMany({
        where: {
          organizationId: ctx.orgId,
          ...(ctx.branchId ? { branchId: ctx.branchId } : {}),
          status: 'ACTIVE',
          ...(input.student_id ? { id: input.student_id } : {}),
          ...(input.room_id
            ? { roomAssignments: { some: { roomId: input.room_id, assignedTo: null } } }
            : {}),
        },
        include: {
          roomAssignments: {
            where: { assignedTo: null },
            include: { room: true },
          },
        },
      });

      const isSingleCustom = Boolean(input.student_id && input.custom_amount_minor !== undefined);
      let generatedCount = 0;
      let skippedCount = 0;

      for (const s of students) {
        if (!isSingleCustom) {
          const existing = await tx.invoice.findFirst({
            where: {
              organizationId: ctx.orgId,
              studentId: s.id,
              dueDate: { gte: monthStart, lte: monthEnd },
            },
            select: { id: true },
          });
          if (existing) {
            skippedCount += 1;
            continue;
          }
        }

        const room = s.roomAssignments[0]?.room;
        const feeItems = Array.isArray(room?.feeItems)
          ? (room.feeItems as Array<{ title?: string; amount_minor?: number }>)
          : [];

        const lines: Array<{ description: string; amountMinor: bigint }> = [];
        let totalMinor = 0;

        if (input.custom_amount_minor !== undefined) {
          totalMinor = input.custom_amount_minor;
          lines.push({
            description: input.description || `Tuition Fee (${input.month})`,
            amountMinor: BigInt(totalMinor),
          });
        } else {
          const baseFee = Number(room?.baseFeeMinor ?? 0);
          if (baseFee > 0) {
            totalMinor += baseFee;
            lines.push({
              description: `${room?.name ?? 'Class'} Base Fee (${input.month})`,
              amountMinor: BigInt(baseFee),
            });
          }
          for (const item of feeItems) {
            const amt = Number(item.amount_minor ?? 0);
            if (amt > 0) {
              totalMinor += amt;
              lines.push({
                description: `${item.title || 'Fee Item'} (${input.month})`,
                amountMinor: BigInt(amt),
              });
            }
          }
        }

        if (totalMinor <= 0) {
          skippedCount += 1;
          continue;
        }

        await tx.invoice.create({
          data: {
            organizationId: ctx.orgId,
            branchId: s.branchId,
            studentId: s.id,
            status: InvoiceStatus.ISSUED,
            totalMinor: BigInt(totalMinor),
            currency: 'INR',
            dueDate,
            lines: { create: lines },
          },
        });
        generatedCount += 1;
      }

      return {
        month: input.month,
        generated_count: generatedCount,
        skipped_count: skippedCount,
      };
    });
  }

  async updateInvoiceAmount(
    ctx: TenantContext,
    invoiceId: string,
    input: { total_minor: number; discount_reason?: string },
  ) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const invoice = await tx.invoice.findFirst({
        where: {
          id: invoiceId,
          organizationId: ctx.orgId,
          ...(ctx.branchId ? { branchId: ctx.branchId } : {}),
        },
        include: { payments: true, lines: true },
      });
      if (!invoice) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Invoice not found.');
      }

      const paidSoFar = invoice.payments
        .filter((p) => p.status === 'SETTLED')
        .reduce((sum, p) => sum + Number(p.amountMinor), 0);

      if (input.total_minor < paidSoFar) {
        throw new ApiException(
          HttpStatus.BAD_REQUEST,
          'VALIDATION_ERROR',
          `New amount (₹${(input.total_minor / 100).toFixed(0)}) cannot be less than already paid (₹${(paidSoFar / 100).toFixed(0)}).`,
        );
      }

      const prevTotal = Number(invoice.totalMinor);
      const diff = input.total_minor - prevTotal;
      const nextStatus =
        input.total_minor <= paidSoFar
          ? InvoiceStatus.PAID
          : paidSoFar > 0
            ? InvoiceStatus.PARTIALLY_PAID
            : InvoiceStatus.ISSUED;

      if (diff !== 0) {
        await tx.invoiceLine.create({
          data: {
            invoiceId: invoice.id,
            description:
              input.discount_reason?.trim() ||
              (diff < 0 ? 'Admin Discount / Adjustment' : 'Admin Fee Adjustment'),
            amountMinor: BigInt(diff),
          },
        });
      }

      const updated = await tx.invoice.update({
        where: { id: invoice.id },
        data: {
          totalMinor: BigInt(input.total_minor),
          status: nextStatus,
        },
        include: { lines: true, payments: true },
      });

      await this.audit.logTx(tx, ctx, {
        entityType: 'invoice',
        entityId: invoice.id,
        action: 'INVOICE_AMOUNT_UPDATED',
        beforeState: { total_minor: prevTotal, status: invoice.status },
        afterState: {
          total_minor: input.total_minor,
          status: nextStatus,
          reason: input.discount_reason ?? null,
        },
      });

      return this.serializeInvoice(updated);
    });
  }
}
