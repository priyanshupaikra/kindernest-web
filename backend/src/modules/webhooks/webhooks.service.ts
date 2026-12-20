import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import { InvoiceStatus, LedgerEntryType, Prisma } from '@prisma/client';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { ApiException } from '../../common/errors/api-error';
import {
  paymentFailedEvent,
  paymentReceivedEvent,
} from '../../common/notifications/billing-notifications';
import { NotificationPublisherService } from '../../common/notifications/notification-publisher.service';
import { verifyHmacSignature } from '../../common/security/crypto.util';
import { PrismaService } from '../../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.module';

@Injectable()
export class WebhooksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
    @Optional() private readonly notifier?: NotificationPublisherService,
  ) {}

  private verifyCashfreeSignature(
    timestamp: string | undefined,
    rawBody: string,
    signature: string | undefined,
    secret: string,
  ): boolean {
    if (!timestamp || !signature) return false;
    const expected = createHmac('sha256', secret)
      .update(`${timestamp}${rawBody}`)
      .digest('base64');
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(signature, 'utf8');
    return a.length === b.length && timingSafeEqual(a, b);
  }

  async handleProviderWebhook(
    provider: string,
    signature: string | undefined,
    payload: Record<string, unknown>,
    timestamp?: string,
    rawBody?: string,
  ) {
    const normalizedProvider = provider.toLowerCase();
    if (!['stripe', 'razorpay', 'cashfree'].includes(normalizedProvider)) {
      throw new ApiException(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', 'Unsupported PSP.');
    }

    if (normalizedProvider === 'cashfree') {
      const cfSecret =
        process.env.CASHFREE_WEBHOOK_SECRET?.trim() ||
        process.env.CASHFREE_SECRET_KEY?.trim();
      if (cfSecret && signature) {
        const bodyStr = rawBody ?? JSON.stringify(payload);
        if (!this.verifyCashfreeSignature(timestamp, bodyStr, signature, cfSecret)) {
          throw new ApiException(
            HttpStatus.UNAUTHORIZED,
            'UNAUTHORIZED',
            'Invalid Cashfree webhook signature.',
          );
        }
      }
    } else {
      const secret =
        normalizedProvider === 'razorpay'
          ? process.env.RAZORPAY_WEBHOOK_SECRET || process.env.RAZORPAY_KEY_SECRET
          : process.env.STRIPE_WEBHOOK_SECRET;

      if (secret && signature) {
        if (!verifyHmacSignature(rawBody ?? JSON.stringify(payload), signature, secret)) {
          throw new ApiException(
            HttpStatus.UNAUTHORIZED,
            'UNAUTHORIZED',
            'Invalid webhook signature.',
          );
        }
      } else if (secret && !signature) {
        throw new ApiException(
          HttpStatus.UNAUTHORIZED,
          'UNAUTHORIZED',
          'Missing webhook signature.',
        );
      }
    }

    const dataObj = (payload.data ?? {}) as Record<string, unknown>;
    const cfOrder = (dataObj.order ?? {}) as Record<string, unknown>;
    const cfPayment = (dataObj.payment ?? {}) as Record<string, unknown>;
    const cfCustomer = (dataObj.customer_details ?? {}) as Record<string, unknown>;
    const rzpPayment = ((payload.payload as Record<string, unknown> | undefined)?.payment as
      | Record<string, unknown>
      | undefined)?.entity as Record<string, unknown> | undefined;
    const rzpNotes = (rzpPayment?.notes ?? {}) as Record<string, unknown>;

    const providerEventId = String(
      cfPayment.cf_payment_id ??
        rzpPayment?.id ??
        payload.id ??
        payload.event_id ??
        payload.provider_event_id ??
        cfOrder.order_id ??
        '',
    );
    if (!providerEventId) {
      throw new ApiException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'VALIDATION_ERROR',
        'Missing provider_event_id.',
      );
    }

    const existing = await this.prisma.webhookEvent.findUnique({
      where: {
        provider_providerEventId: {
          provider: normalizedProvider,
          providerEventId,
        },
      },
    });

    if (existing) {
      return { status: 'DUPLICATE', provider: normalizedProvider, provider_event_id: providerEventId };
    }

    await this.prisma.webhookEvent.create({
      data: {
        provider: normalizedProvider,
        providerEventId,
        payload: payload as Prisma.InputJsonValue,
      },
    });

    const eventType = String(payload.event ?? payload.type ?? '');
    const orderIdStr = String(cfOrder.order_id ?? rzpNotes.order_id ?? '');

    let invoiceId = payload.invoice_id
      ? String(payload.invoice_id)
      : rzpNotes.invoice_id
        ? String(rzpNotes.invoice_id)
        : undefined;

    // Resolve invoice from Cashfree order_id format: cf_<12hex>_<ts>
    if (!invoiceId && orderIdStr.startsWith('cf_')) {
      const hexPrefix = orderIdStr.slice(3, 15);
      if (/^[0-9a-f]{12}$/i.test(hexPrefix)) {
        const prefixDash = `${hexPrefix.slice(0, 8)}-${hexPrefix.slice(8, 12)}`;
        const candidates = await this.prisma.invoice.findMany({
          where: { status: { in: [InvoiceStatus.ISSUED, InvoiceStatus.PARTIALLY_PAID, InvoiceStatus.OVERDUE] } },
          select: { id: true },
          take: 200,
        });
        invoiceId = candidates.find((c) => c.id.toLowerCase().startsWith(prefixDash.toLowerCase()))?.id;
      }
    }

    const payerId = payload.payer_id
      ? String(payload.payer_id)
      : cfCustomer.customer_id
        ? String(cfCustomer.customer_id)
        : undefined;

    const amountMinor = payload.amount_minor
      ? BigInt(Number(payload.amount_minor))
      : cfPayment.payment_amount
        ? BigInt(Math.round(Number(cfPayment.payment_amount) * 100))
        : cfOrder.order_amount
          ? BigInt(Math.round(Number(cfOrder.order_amount) * 100))
          : rzpPayment?.amount
            ? BigInt(Number(rzpPayment.amount))
            : undefined;

    const isSuccessPayment =
      eventType === 'payment.captured' ||
      eventType === 'payment_intent.succeeded' ||
      (eventType === 'PAYMENT_SUCCESS_WEBHOOK' &&
        String(cfPayment.payment_status ?? 'SUCCESS') === 'SUCCESS');

    if (isSuccessPayment && invoiceId) {
      const invoice = await this.prisma.invoice.findUnique({
        where: { id: invoiceId },
        include: { payments: true },
      });
      if (invoice) {
        const providerRef = orderIdStr || providerEventId;
        const alreadyRecorded = invoice.payments.some(
          (p) => p.providerRef === providerRef || p.providerRef === providerEventId,
        );
        if (!alreadyRecorded) {
          const paidSoFar = invoice.payments
            .filter((p) => p.status === 'SETTLED')
            .reduce((sum, p) => sum + Number(p.amountMinor), 0);
          const payMinor = amountMinor ?? invoice.totalMinor;
          const nextStatus =
            paidSoFar + Number(payMinor) >= Number(invoice.totalMinor)
              ? InvoiceStatus.PAID
              : InvoiceStatus.PARTIALLY_PAID;

          const settledPayment = await this.prisma.$transaction(async (tx) => {
            const created = await tx.payment.create({
              data: {
                organizationId: invoice.organizationId,
                branchId: invoice.branchId,
                invoiceId: invoice.id,
                payerId: payerId ?? invoice.studentId,
                amountMinor: payMinor,
                providerRef,
                status: 'SETTLED',
              },
            });

            await tx.invoice.update({
              where: { id: invoice.id },
              data: { status: nextStatus },
            });

            await tx.ledgerEntry.create({
              data: {
                organizationId: invoice.organizationId,
                branchId: invoice.branchId,
                invoiceId: invoice.id,
                payerId: payerId ?? invoice.studentId,
                entryType: LedgerEntryType.CREDIT,
                amountMinor: payMinor,
                currency: invoice.currency,
                reason: `PSP webhook settlement (${normalizedProvider})`,
              },
            });
            return created;
          });

          if (this.notifier) {
            void this.notifier.publish(
              paymentReceivedEvent(
                {
                  id: invoice.id,
                  orgId: invoice.organizationId,
                  branchId: invoice.branchId,
                  studentId: invoice.studentId,
                  currency: invoice.currency,
                  totalMinor: Number(invoice.totalMinor),
                },
                settledPayment.id,
                Number(payMinor),
                nextStatus === InvoiceStatus.PAID,
              ),
            );
          }

          this.realtime.emit('invoice.updated', invoice.organizationId, invoice.branchId, {
            invoice_id: invoice.id,
            status: nextStatus,
          });
        }
      }
    }

    const isFailedPayment =
      eventType === 'payment.failed' ||
      eventType === 'payment_intent.payment_failed' ||
      (eventType === 'PAYMENT_FAILED_WEBHOOK') ||
      (eventType === 'PAYMENT_SUCCESS_WEBHOOK' && String(cfPayment.payment_status ?? '') === 'FAILED');

    if (isFailedPayment && invoiceId && this.notifier) {
      const invoice = await this.prisma.invoice.findUnique({ where: { id: invoiceId } });
      if (invoice) {
        void this.notifier.publish(
          paymentFailedEvent(
            {
              id: invoice.id,
              orgId: invoice.organizationId,
              branchId: invoice.branchId,
              studentId: invoice.studentId,
              currency: invoice.currency,
              totalMinor: Number(invoice.totalMinor),
            },
            orderIdStr || providerEventId,
          ),
        );
      }
    }

    return {
      status: 'PROCESSED',
      provider: normalizedProvider,
      provider_event_id: providerEventId,
    };
  }
}
