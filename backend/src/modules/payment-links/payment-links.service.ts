import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import { InvoiceStatus } from '@prisma/client';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { ApiException } from '../../common/errors/api-error';
import { TenantContext } from '../../common/middleware/tenant-context.middleware';
import { formatMoney } from '../../common/notifications/billing-notifications';
import { NotificationPublisherService } from '../../common/notifications/notification-publisher.service';
import { getJwtSecret } from '../../common/security/crypto.util';
import { PrismaService } from '../../prisma/prisma.service';
import { BillingService } from '../billing/billing.service';

const LINK_TTL_DAYS = 30;
const OPEN_STATUSES: InvoiceStatus[] = [
  InvoiceStatus.ISSUED,
  InvoiceStatus.PARTIALLY_PAID,
  InvoiceStatus.OVERDUE,
];

interface LinkClaims {
  o: string; // organization id
  b: string; // branch id
  s: string; // student id
  exp: number; // unix seconds
}

const b64 = (buf: Buffer | string) => Buffer.from(buf).toString('base64url');

function sign(payload: string): string {
  return createHmac('sha256', `paylink:${getJwtSecret()}`).update(payload).digest('base64url');
}

export function createPaymentLinkToken(claims: Omit<LinkClaims, 'exp'>, ttlDays = LINK_TTL_DAYS) {
  const exp = Math.floor(Date.now() / 1000) + ttlDays * 86400;
  const payload = b64(JSON.stringify({ ...claims, exp }));
  return { token: `${payload}.${sign(payload)}`, expiresAt: new Date(exp * 1000) };
}

export function verifyPaymentLinkToken(token: string): LinkClaims | null {
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return null;
  const expected = sign(payload);
  const a = Buffer.from(sig);
  const e = Buffer.from(expected);
  if (a.length !== e.length || !timingSafeEqual(a, e)) return null;
  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as LinkClaims;
    if (!claims.o || !claims.b || !claims.s || claims.exp < Math.floor(Date.now() / 1000)) return null;
    return claims;
  } catch {
    return null;
  }
}

@Injectable()
export class PaymentLinksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly billing: BillingService,
    @Optional() private readonly notifier?: NotificationPublisherService,
  ) {}

  private publicBaseUrl(): string {
    const explicit = process.env.PUBLIC_WEB_URL?.trim();
    if (explicit) return explicit.replace(/\/$/, '');
    const origin = process.env.CORS_ORIGIN?.split(',')
      .map((o) => o.trim())
      .find((o) => o && o !== '*');
    return (origin ?? 'http://localhost:3001').replace(/\/$/, '');
  }

  /** Server-side context acting as the student's paying guardian (no login needed for the link). */
  private async payerContext(claims: LinkClaims): Promise<TenantContext> {
    const ctx: TenantContext = {
      orgId: claims.o,
      branchId: claims.b,
      role: 'BRANCH_ADMIN',
      userId: '00000000-0000-0000-0000-000000000000',
      branchIds: [claims.b],
    };
    const payer = await this.prisma.withTenantContext(ctx, (tx) =>
      tx.guardianship.findFirst({
        where: {
          organizationId: claims.o,
          studentId: claims.s,
          canPay: true,
          approvedByAdmin: true,
        },
        orderBy: [{ isPrimary: 'desc' }],
        select: { guardianId: true },
      }),
    );
    if (!payer) {
      throw new ApiException(
        HttpStatus.FORBIDDEN,
        'NOT_PAYER',
        'No approved guardian is set up to pay for this student.',
      );
    }
    return { ...ctx, role: 'PARENT', userId: payer.guardianId };
  }

  private claimsOrThrow(token: string): LinkClaims {
    const claims = verifyPaymentLinkToken(token);
    if (!claims) {
      throw new ApiException(
        HttpStatus.FORBIDDEN,
        'FORBIDDEN_ROLE',
        'This payment link is invalid or has expired. Please ask the school for a new one.',
      );
    }
    return claims;
  }

  private async openInvoices(ctx: TenantContext, studentId: string) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const invoices = await tx.invoice.findMany({
        where: { organizationId: ctx.orgId, studentId, status: { in: OPEN_STATUSES } },
        include: { lines: true, payments: true },
        orderBy: { dueDate: 'asc' },
      });
      return invoices.map((inv) => {
        const paid = inv.payments
          .filter((p) => p.status === 'SETTLED')
          .reduce((sum, p) => sum + Number(p.amountMinor), 0);
        const total = Number(inv.totalMinor);
        return {
          id: inv.id,
          description: inv.lines.map((l) => l.description).join(', ') || 'School fees',
          due_date: inv.dueDate.toISOString().slice(0, 10),
          status: inv.status,
          total_minor: total,
          paid_minor: paid,
          balance_minor: Math.max(0, total - paid),
          currency: inv.currency,
        };
      });
    });
  }

  /** Admin: mint a link for one student; optionally push it to the parents' notifications. */
  async createLink(ctx: TenantContext, studentId: string, sendNotification: boolean) {
    const student = await this.prisma.withTenantContext(ctx, (tx) =>
      tx.student.findFirst({
        where: { id: studentId, organizationId: ctx.orgId },
        select: { id: true, firstName: true, lastName: true, branchId: true },
      }),
    );
    if (!student) {
      throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Student not found.');
    }
    if (ctx.branchId && student.branchId !== ctx.branchId && ctx.role !== 'HQ_SUPER_ADMIN') {
      throw new ApiException(HttpStatus.FORBIDDEN, 'FORBIDDEN_BRANCH', 'Student is in another branch.');
    }

    const invoices = await this.openInvoices(ctx, studentId);
    const outstanding = invoices.reduce((s, i) => s + i.balance_minor, 0);
    const currency = invoices[0]?.currency ?? 'INR';
    const { token, expiresAt } = createPaymentLinkToken({
      o: ctx.orgId,
      b: student.branchId,
      s: studentId,
    });
    const url = `${this.publicBaseUrl()}/pay/${token}`;
    const studentName = `${student.firstName} ${student.lastName}`.trim();

    let notified = false;
    if (sendNotification && this.notifier && outstanding > 0) {
      void this.notifier.publish({
        eventType: 'PaymentLinkShared',
        orgId: ctx.orgId,
        branchId: student.branchId,
        aggregateId: studentId,
        // New notification per link / per outstanding amount; retries of the same call dedupe.
        idempotencyKey: `link:${outstanding}:${Math.floor(Date.now() / 60000)}`,
        payload: {
          title: `Fee payment link for ${studentName}`,
          body: `${formatMoney(outstanding, currency)} is due. Tap to pay securely online.`,
          link: url,
          entityType: 'student',
          entityId: studentId,
          audience: { kind: 'GUARDIANS_OF_STUDENT', studentId },
        },
      });
      notified = true;
    }

    return {
      url,
      token,
      expires_at: expiresAt.toISOString(),
      student_id: studentId,
      student_name: studentName,
      outstanding_minor: outstanding,
      currency,
      invoice_count: invoices.length,
      notified,
      share_text:
        outstanding > 0
          ? `Fee payment for ${studentName}: ${formatMoney(outstanding, currency)} due. Pay securely here: ${url}`
          : `No fees are due for ${studentName} right now. ${url}`,
    };
  }

  /** Public: what the parent sees when opening the link. */
  async getLinkSummary(token: string) {
    const claims = this.claimsOrThrow(token);
    const ctx = await this.payerContext(claims).catch(() => null);
    const readCtx: TenantContext = ctx ?? {
      orgId: claims.o,
      branchId: claims.b,
      role: 'BRANCH_ADMIN',
      userId: '00000000-0000-0000-0000-000000000000',
      branchIds: [claims.b],
    };
    const [info, invoices] = await Promise.all([
      this.prisma.withTenantContext(readCtx, async (tx) => {
        const [student, org] = await Promise.all([
          tx.student.findFirst({
            where: { id: claims.s, organizationId: claims.o },
            select: { firstName: true, lastName: true },
          }),
          tx.organization.findUnique({ where: { id: claims.o }, select: { name: true } }),
        ]);
        return { student, org };
      }),
      this.openInvoices(readCtx, claims.s),
    ]);
    if (!info.student) {
      throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Student not found.');
    }
    return {
      school_name: info.org?.name ?? 'School',
      student_name: `${info.student.firstName} ${info.student.lastName}`.trim(),
      gateway: await this.billing.getActiveGateway(readCtx),
      payable: Boolean(ctx),
      outstanding_minor: invoices.reduce((s, i) => s + i.balance_minor, 0),
      currency: invoices[0]?.currency ?? 'INR',
      invoices,
    };
  }

  private async assertInvoiceBelongs(ctx: TenantContext, claims: LinkClaims, invoiceId: string) {
    const ok = await this.prisma.withTenantContext(ctx, (tx) =>
      tx.invoice.findFirst({
        where: { id: invoiceId, organizationId: claims.o, studentId: claims.s },
        select: { id: true },
      }),
    );
    if (!ok) {
      throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Invoice not found for this link.');
    }
  }

  async createOrder(token: string, invoiceId: string, amountMinor?: number, returnUrl?: string) {
    const claims = this.claimsOrThrow(token);
    const ctx = await this.payerContext(claims);
    await this.assertInvoiceBelongs(ctx, claims, invoiceId);
    return this.billing.createPaymentOrder(ctx, invoiceId, amountMinor, returnUrl);
  }

  async verify(
    token: string,
    invoiceId: string,
    input: Parameters<BillingService['verifyPayment']>[2],
  ) {
    const claims = this.claimsOrThrow(token);
    const ctx = await this.payerContext(claims);
    await this.assertInvoiceBelongs(ctx, claims, invoiceId);
    // Cashfree order ids are minted as cf_<first 12 hex of invoice id>_<ts>; refuse an order
    // that was created for a different invoice so a paid order can't settle another invoice.
    if (input.txnid) {
      // PayU transaction ids are minted as pu<first 12 hex of invoice id><ts>.
      if (!input.txnid.startsWith(`pu${invoiceId.replace(/-/g, '').slice(0, 12)}`)) {
        throw new ApiException(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', 'Order does not match this invoice.');
      }
    }
    if (input.order_id && input.gateway !== 'razorpay') {
      const prefix = `cf_${invoiceId.replace(/-/g, '').slice(0, 12)}_`;
      if (!input.order_id.startsWith(prefix)) {
        throw new ApiException(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', 'Order does not match this invoice.');
      }
    }
    return this.billing.verifyPayment(ctx, invoiceId, input);
  }
}
