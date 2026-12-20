import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma, SubscriptionCycle, SubscriptionStatus } from '@prisma/client';
import { ApiException } from '../../common/errors/api-error';
import { TenantContext } from '../../common/middleware/tenant-context.middleware';
import { PrismaService } from '../../prisma/prisma.service';

export const SEAT_TIERS = [100, 150, 200, 250, 300, 350, 400] as const;
export type SeatTier = (typeof SEAT_TIERS)[number];

export const PLAN_PRICING_INR: Record<SeatTier, Record<SubscriptionCycle, number>> = {
  100: { MONTHLY: 2999, SIX_MONTH: 15999, YEARLY: 29999 },
  150: { MONTHLY: 3999, SIX_MONTH: 21499, YEARLY: 39999 },
  200: { MONTHLY: 4999, SIX_MONTH: 26999, YEARLY: 49999 },
  250: { MONTHLY: 5999, SIX_MONTH: 32499, YEARLY: 59999 },
  300: { MONTHLY: 6999, SIX_MONTH: 37999, YEARLY: 69999 },
  350: { MONTHLY: 7999, SIX_MONTH: 43499, YEARLY: 79999 },
  400: { MONTHLY: 8999, SIX_MONTH: 48999, YEARLY: 89999 },
};

const DEFAULT_PLANS = SEAT_TIERS.map((tier, idx) => ({
  name: tier === 100 ? 'Starter 100' : tier === 200 ? 'Growth 200' : `Plan ${tier}`,
  seatLimit: tier,
  description: `Up to ${tier} combined Admins, Teachers & Students.`,
  badge: tier === 200 ? 'POPULAR' : null,
  features: [
    `Up to ${tier} combined users (Admin + Teacher + Student)`,
    'Attendance, Daily Reports & Parent App',
    'Fee Collect, Receipts & Reminders',
    'PDF Directory Export & Broadcasts',
  ],
  monthlyPriceInr: PLAN_PRICING_INR[tier].MONTHLY,
  sixMonthPriceInr: PLAN_PRICING_INR[tier].SIX_MONTH,
  yearlyPriceInr: PLAN_PRICING_INR[tier].YEARLY,
  isActive: true,
  sortOrder: idx + 1,
}));

@Injectable()
export class SubscriptionService {
  constructor(private readonly prisma: PrismaService) {}

  getPricingCatalog() {
    return {
      tiers: SEAT_TIERS,
      pricing: PLAN_PRICING_INR,
    };
  }

  async ensureDefaultPlans() {
    const count = await this.prisma.subscriptionPlan.count();
    if (count === 0) {
      await this.prisma.subscriptionPlan.createMany({
        data: DEFAULT_PLANS,
      });
    }
  }

  async listPlans(includeInactive = false) {
    await this.ensureDefaultPlans();
    const plans = await this.prisma.subscriptionPlan.findMany({
      where: includeInactive ? undefined : { isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { seatLimit: 'asc' }, { createdAt: 'asc' }],
    });
    return {
      plans: plans.map((p) => ({
        id: p.id,
        name: p.name,
        seat_limit: p.seatLimit,
        description: p.description,
        badge: p.badge,
        features: p.features,
        monthly_price_inr: p.monthlyPriceInr,
        six_month_price_inr: p.sixMonthPriceInr,
        yearly_price_inr: p.yearlyPriceInr,
        is_active: p.isActive,
        sort_order: p.sortOrder,
      })),
    };
  }

  async createPlan(input: {
    name: string;
    seat_limit: number;
    description?: string;
    badge?: string | null;
    features?: string[];
    monthly_price_inr: number;
    six_month_price_inr: number;
    yearly_price_inr: number;
    is_active?: boolean;
    sort_order?: number;
  }) {
    const created = await this.prisma.subscriptionPlan.create({
      data: {
        name: input.name.trim(),
        seatLimit: input.seat_limit,
        description: input.description?.trim() ?? '',
        badge: input.badge?.trim() || null,
        features: input.features ?? [],
        monthlyPriceInr: input.monthly_price_inr,
        sixMonthPriceInr: input.six_month_price_inr,
        yearlyPriceInr: input.yearly_price_inr,
        isActive: input.is_active ?? true,
        sortOrder: input.sort_order ?? 0,
      },
    });
    return { id: created.id, name: created.name };
  }

  async updatePlan(
    id: string,
    input: {
      name?: string;
      seat_limit?: number;
      description?: string;
      badge?: string | null;
      features?: string[];
      monthly_price_inr?: number;
      six_month_price_inr?: number;
      yearly_price_inr?: number;
      is_active?: boolean;
      sort_order?: number;
    },
  ) {
    const existing = await this.prisma.subscriptionPlan.findUnique({ where: { id } });
    if (!existing) {
      throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Subscription plan not found.');
    }
    const updated = await this.prisma.subscriptionPlan.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.seat_limit !== undefined ? { seatLimit: input.seat_limit } : {}),
        ...(input.description !== undefined ? { description: input.description.trim() } : {}),
        ...(input.badge !== undefined ? { badge: input.badge?.trim() || null } : {}),
        ...(input.features !== undefined ? { features: input.features } : {}),
        ...(input.monthly_price_inr !== undefined ? { monthlyPriceInr: input.monthly_price_inr } : {}),
        ...(input.six_month_price_inr !== undefined ? { sixMonthPriceInr: input.six_month_price_inr } : {}),
        ...(input.yearly_price_inr !== undefined ? { yearlyPriceInr: input.yearly_price_inr } : {}),
        ...(input.is_active !== undefined ? { isActive: input.is_active } : {}),
        ...(input.sort_order !== undefined ? { sortOrder: input.sort_order } : {}),
      },
    });
    return { id: updated.id, name: updated.name, is_active: updated.isActive };
  }

  async deletePlan(id: string) {
    const existing = await this.prisma.subscriptionPlan.findUnique({ where: { id } });
    if (!existing) {
      throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Subscription plan not found.');
    }
    await this.prisma.subscriptionPlan.delete({ where: { id } });
    return { deleted: true, id };
  }

  getBasePriceInr(seatLimit: number, cycle: SubscriptionCycle): number {
    const tier = SEAT_TIERS.find((t) => t === seatLimit);
    if (!tier) {
      throw new ApiException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        `Invalid seat limit. Choose one of: ${SEAT_TIERS.join(', ')}.`,
      );
    }
    return PLAN_PRICING_INR[tier][cycle];
  }

  getPlanCyclePrice(
    plan: { monthlyPriceInr: number; sixMonthPriceInr: number; yearlyPriceInr: number },
    cycle: SubscriptionCycle,
  ): number {
    if (cycle === 'MONTHLY') return plan.monthlyPriceInr;
    if (cycle === 'SIX_MONTH') return plan.sixMonthPriceInr;
    return plan.yearlyPriceInr;
  }

  computeExpiryDate(startsAt: Date, cycle: SubscriptionCycle): Date {
    const expires = new Date(startsAt);
    if (cycle === 'MONTHLY') {
      expires.setMonth(expires.getMonth() + 1);
    } else if (cycle === 'SIX_MONTH') {
      expires.setMonth(expires.getMonth() + 6);
    } else {
      expires.setFullYear(expires.getFullYear() + 1);
    }
    return expires;
  }

  async validateCouponForAmount(basePriceInr: number, couponCode?: string) {
    const code = couponCode?.trim().toUpperCase();
    if (!code) {
      return { valid: false, discount_inr: 0, final_price_inr: basePriceInr, coupon_code: null };
    }
    const coupon = await this.prisma.subscriptionCoupon.findUnique({ where: { code } });
    if (!coupon || !coupon.isActive) {
      throw new ApiException(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', 'Invalid or inactive coupon code.');
    }
    if (coupon.validUntil && coupon.validUntil.getTime() <= Date.now()) {
      throw new ApiException(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', 'This coupon has expired.');
    }
    if (coupon.maxUses !== null && coupon.usedCount >= coupon.maxUses) {
      throw new ApiException(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', 'Coupon usage limit has been reached.');
    }
    const discountInr =
      coupon.discountType === 'PERCENT'
        ? Math.round((basePriceInr * Math.min(100, Math.max(0, coupon.discountValue))) / 100)
        : Math.min(basePriceInr, Math.max(0, coupon.discountValue));

    return {
      valid: true,
      coupon_code: coupon.code,
      discount_type: coupon.discountType,
      discount_value: coupon.discountValue,
      discount_inr: discountInr,
      final_price_inr: Math.max(0, basePriceInr - discountInr),
    };
  }

  async activatePlanTx(
    tx: Prisma.TransactionClient,
    input: {
      organizationId: string;
      planId?: string;
      planName?: string;
      seatLimit?: number;
      cycle: SubscriptionCycle;
      basePriceInr?: number;
      couponCode?: string;
    },
  ) {
    let planRecord = null;
    if (input.planId) {
      planRecord = await tx.subscriptionPlan.findUnique({ where: { id: input.planId } });
      if (!planRecord) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Subscription plan not found.');
      }
    }

    const seatLimit = input.seatLimit ?? planRecord?.seatLimit ?? 100;
    const planName = input.planName?.trim() || planRecord?.name || `Up to ${seatLimit} Users`;
    const basePriceInr =
      input.basePriceInr !== undefined
        ? input.basePriceInr
        : planRecord
          ? this.getPlanCyclePrice(planRecord, input.cycle)
          : this.getBasePriceInr(seatLimit, input.cycle);

    const normalizedCode = input.couponCode?.trim().toUpperCase() || null;
    let discountInr = 0;
    let appliedCode: string | null = null;

    if (normalizedCode) {
      const coupon = await tx.subscriptionCoupon.findUnique({ where: { code: normalizedCode } });
      if (!coupon || !coupon.isActive) {
        throw new ApiException(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', 'Invalid or inactive coupon code.');
      }
      if (coupon.validUntil && coupon.validUntil.getTime() <= Date.now()) {
        throw new ApiException(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', 'This coupon has expired.');
      }
      if (coupon.maxUses !== null && coupon.usedCount >= coupon.maxUses) {
        throw new ApiException(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', 'Coupon usage limit has been reached.');
      }
      discountInr =
        coupon.discountType === 'PERCENT'
          ? Math.round((basePriceInr * Math.min(100, Math.max(0, coupon.discountValue))) / 100)
          : Math.min(basePriceInr, Math.max(0, coupon.discountValue));
      appliedCode = coupon.code;

      await tx.subscriptionCoupon.update({
        where: { id: coupon.id },
        data: { usedCount: coupon.usedCount + 1 },
      });
    }

    const finalPriceInr = Math.max(0, basePriceInr - discountInr);
    const startsAt = new Date();
    const expiresAt = this.computeExpiryDate(startsAt, input.cycle);

    return tx.schoolSubscription.upsert({
      where: { organizationId: input.organizationId },
      create: {
        organizationId: input.organizationId,
        planId: planRecord?.id ?? null,
        planName,
        seatLimit,
        cycle: input.cycle,
        status: 'ACTIVE',
        basePriceInr,
        discountInr,
        finalPriceInr,
        couponCode: appliedCode,
        startsAt,
        expiresAt,
      },
      update: {
        planId: planRecord?.id ?? null,
        planName,
        seatLimit,
        cycle: input.cycle,
        status: 'ACTIVE',
        basePriceInr,
        discountInr,
        finalPriceInr,
        couponCode: appliedCode,
        startsAt,
        expiresAt,
      },
    });
  }

  private getCashfreeConfig() {
    const appId = process.env.CASHFREE_APP_ID?.trim();
    const secretKey = process.env.CASHFREE_SECRET_KEY?.trim();
    if (!appId || !secretKey) {
      throw new ApiException(
        HttpStatus.SERVICE_UNAVAILABLE,
        'FEATURE_DISABLED',
        'Cashfree credentials are not configured.',
      );
    }
    const envMode = process.env.CASHFREE_ENV?.trim().toLowerCase();
    const isProd = envMode === 'production' || envMode === 'prod';
    return {
      appId,
      secretKey,
      mode: (isProd ? 'production' : 'sandbox') as 'sandbox' | 'production',
      baseUrl: isProd ? 'https://api.cashfree.com/pg' : 'https://sandbox.cashfree.com/pg',
    };
  }

  async createCashfreeCheckout(
    ctx: TenantContext,
    input: { plan_id: string; cycle: SubscriptionCycle; coupon_code?: string },
  ) {
    const plan = await this.prisma.subscriptionPlan.findUnique({ where: { id: input.plan_id } });
    if (!plan || !plan.isActive) {
      throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Subscription plan not found or inactive.');
    }

    const basePriceInr = this.getPlanCyclePrice(plan, input.cycle);
    const couponEval = input.coupon_code?.trim()
      ? await this.validateCouponForAmount(basePriceInr, input.coupon_code)
      : { discount_inr: 0, final_price_inr: basePriceInr, coupon_code: null };

    // If 100% discounted (₹0), activate immediately without Cashfree
    if (couponEval.final_price_inr <= 0) {
      const saved = await this.prisma.$transaction((tx) =>
        this.activatePlanTx(tx, {
          organizationId: ctx.orgId,
          planId: plan.id,
          cycle: input.cycle,
          couponCode: couponEval.coupon_code ?? undefined,
        }),
      );
      return {
        free_activated: true,
        status: saved.status,
        expires_at: saved.expiresAt.toISOString(),
      };
    }

    const cf = this.getCashfreeConfig();
    const payer = await this.prisma.user.findUnique({
      where: { id: ctx.userId },
      select: { fullName: true, email: true, phone: true },
    });
    const cleanPhone = (payer?.phone || '').replace(/\D/g, '').slice(-10) || '9999999999';
    const orderId = `sub_${ctx.orgId.replace(/-/g, '').slice(0, 10)}_${Date.now().toString(36)}`;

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
        order_amount: Number(couponEval.final_price_inr.toFixed(2)),
        order_currency: 'INR',
        customer_details: {
          customer_id: ctx.userId,
          customer_name: payer?.fullName || 'School Admin',
          customer_email: payer?.email || 'admin@kindernest.in',
          customer_phone: cleanPhone,
        },
        order_note: `Kindernest ${plan.name} (${input.cycle})`,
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
        body.message || 'Failed to create Cashfree subscription order.',
      );
    }

    return {
      free_activated: false,
      gateway: 'cashfree' as const,
      mode: cf.mode,
      order_id: body.order_id,
      payment_session_id: body.payment_session_id,
      amount_inr: couponEval.final_price_inr,
      plan_id: plan.id,
      cycle: input.cycle,
      coupon_code: couponEval.coupon_code,
    };
  }

  async verifyCashfreeCheckout(
    ctx: TenantContext,
    input: { order_id: string; plan_id: string; cycle: SubscriptionCycle; coupon_code?: string },
  ) {
    const cf = this.getCashfreeConfig();
    const res = await fetch(`${cf.baseUrl}/orders/${encodeURIComponent(input.order_id)}`, {
      method: 'GET',
      headers: {
        'x-client-id': cf.appId,
        'x-client-secret': cf.secretKey,
        'x-api-version': '2023-08-01',
      },
    });
    const orderData = (await res.json()) as {
      order_status?: string;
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

    const saved = await this.prisma.$transaction((tx) =>
      this.activatePlanTx(tx, {
        organizationId: ctx.orgId,
        planId: input.plan_id,
        cycle: input.cycle,
        couponCode: input.coupon_code,
      }),
    );

    return {
      verified: true,
      status: saved.status,
      plan_name: saved.planName,
      seat_limit: saved.seatLimit,
      expires_at: saved.expiresAt.toISOString(),
    };
  }

  async getCombinedSeatUsage(organizationId: string) {
    const [studentsCount, staffCount] = await Promise.all([
      this.prisma.student.count({
        where: {
          organizationId,
          status: { not: 'WITHDRAWN' },
        },
      }),
      this.prisma.membership.count({
        where: {
          organizationId,
          role: { in: ['BRANCH_ADMIN', 'TEACHER', 'STAFF', 'ACCOUNTANT'] },
        },
      }),
    ]);

    return {
      students_count: studentsCount,
      staff_count: staffCount,
      seats_used: studentsCount + staffCount,
    };
  }

  async getOrgSubscriptionStatus(organizationId: string) {
    const [sub, usage] = await Promise.all([
      this.prisma.schoolSubscription.findUnique({
        where: { organizationId },
      }),
      this.getCombinedSeatUsage(organizationId),
    ]);

    if (!sub) {
      return {
        has_plan: false,
        plan_active: true,
        read_only: false,
        status: 'ACTIVE' as SubscriptionStatus,
        plan_id: null as string | null,
        plan_name: null as string | null,
        seat_limit: 400,
        ...usage,
        cycle: 'MONTHLY' as SubscriptionCycle,
        base_price_inr: 0,
        discount_inr: 0,
        final_price_inr: 0,
        coupon_code: null,
        starts_at: null,
        expires_at: null,
      };
    }

    const isExpired = sub.status !== 'ACTIVE' || sub.expiresAt.getTime() <= Date.now();
    const effectiveStatus: SubscriptionStatus =
      sub.status === 'ACTIVE' && isExpired ? 'EXPIRED' : sub.status;

    return {
      has_plan: true,
      plan_active: !isExpired,
      read_only: isExpired,
      status: effectiveStatus,
      plan_id: sub.planId,
      plan_name: sub.planName,
      seat_limit: sub.seatLimit,
      ...usage,
      cycle: sub.cycle,
      base_price_inr: sub.basePriceInr,
      discount_inr: sub.discountInr,
      final_price_inr: sub.finalPriceInr,
      coupon_code: sub.couponCode,
      starts_at: sub.startsAt.toISOString(),
      expires_at: sub.expiresAt.toISOString(),
    };
  }

  async assertCanWrite(organizationId: string, role: string): Promise<void> {
    if (role === 'HQ_SUPER_ADMIN') {
      return;
    }
    const status = await this.getOrgSubscriptionStatus(organizationId);
    if (status.read_only) {
      throw new ApiException(
        HttpStatus.FORBIDDEN,
        'FORBIDDEN_ROLE',
        'Subscription expired. School is in read-only mode. Contact Super Admin or renew your plan.',
        { reason: 'SUBSCRIPTION_EXPIRED', expires_at: status.expires_at },
      );
    }
  }

  async assertSeatAvailable(organizationId: string, additionalSeats = 1): Promise<void> {
    const status = await this.getOrgSubscriptionStatus(organizationId);
    if (status.has_plan && status.seats_used + additionalSeats > status.seat_limit) {
      throw new ApiException(
        HttpStatus.FORBIDDEN,
        'FORBIDDEN_ROLE',
        `Combined user limit (${status.seat_limit} seats) reached (${status.seats_used}/${status.seat_limit} used). Upgrade your Kindernest plan.`,
        {
          reason: 'SEAT_LIMIT_REACHED',
          seats_used: status.seats_used,
          seat_limit: status.seat_limit,
        },
      );
    }
  }
}
