import { HttpStatus, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { ApiException } from '../../common/errors/api-error';
import { TenantContext } from '../../common/middleware/tenant-context.middleware';
import { maskSecret, openSecret, sealSecret } from '../../common/security/secret-box';
import { PrismaService } from '../../prisma/prisma.service';

export type GatewayName = 'cashfree' | 'razorpay' | 'payu';

interface StoredGateways {
  active?: GatewayName;
  cashfree?: { app_id: string; secret_enc: string; env: 'sandbox' | 'production' };
  razorpay?: { key_id: string; secret_enc: string };
  payu?: { merchant_key: string; salt_enc: string; env: 'test' | 'production' };
}

export interface ResolvedCashfree {
  appId: string;
  secretKey: string;
  mode: 'sandbox' | 'production';
  baseUrl: string;
}
export interface ResolvedRazorpay {
  keyId: string;
  keySecret: string;
}
export interface ResolvedPayu {
  merchantKey: string;
  salt: string;
  mode: 'test' | 'production';
  paymentUrl: string;
  apiUrl: string;
}

/**
 * Per-school payment gateway credentials (so fees land in the SCHOOL's own account), kept in
 * `branches.settings.payment_gateways` with secrets encrypted at rest.
 *
 * Fees are NEVER routed through the platform's own (env) credentials: those belong to the
 * super admin and are used only for subscription payments. A school that has not set up a
 * gateway simply cannot take online fee payments yet.
 */
@Injectable()
export class GatewayConfigService {
  constructor(private readonly prisma: PrismaService) {}

  private async load(ctx: TenantContext): Promise<{ stored: StoredGateways; settings: Record<string, unknown> }> {
    if (!ctx.branchId) return { stored: {}, settings: {} };
    const branch = await this.prisma.withTenantContext(ctx, (tx) =>
      tx.branch.findFirst({
        where: { id: ctx.branchId!, organizationId: ctx.orgId },
        select: { settings: true },
      }),
    );
    const settings = (branch?.settings ?? {}) as Record<string, unknown>;
    return { stored: (settings.payment_gateways ?? {}) as StoredGateways, settings };
  }

  private cashfree(appId: string, secretKey: string, mode: 'sandbox' | 'production'): ResolvedCashfree {
    return {
      appId,
      secretKey,
      mode,
      baseUrl: mode === 'production' ? 'https://api.cashfree.com/pg' : 'https://sandbox.cashfree.com/pg',
    };
  }

  private payu(merchantKey: string, salt: string, mode: 'test' | 'production'): ResolvedPayu {
    return {
      merchantKey,
      salt,
      mode,
      paymentUrl: mode === 'production' ? 'https://secure.payu.in/_payment' : 'https://test.payu.in/_payment',
      apiUrl:
        mode === 'production'
          ? 'https://info.payu.in/merchant/postservice.php?form=2'
          : 'https://test.payu.in/merchant/postservice.php?form=2',
    };
  }

  async cashfreeFor(ctx: TenantContext): Promise<ResolvedCashfree | null> {
    const { stored } = await this.load(ctx);
    if (!stored.cashfree) return null;
    const secret = openSecret(stored.cashfree.secret_enc);
    return secret ? this.cashfree(stored.cashfree.app_id, secret, stored.cashfree.env) : null;
  }

  async razorpayFor(ctx: TenantContext): Promise<ResolvedRazorpay | null> {
    const { stored } = await this.load(ctx);
    if (!stored.razorpay) return null;
    const secret = openSecret(stored.razorpay.secret_enc);
    return secret ? { keyId: stored.razorpay.key_id, keySecret: secret } : null;
  }

  async payuFor(ctx: TenantContext): Promise<ResolvedPayu | null> {
    const { stored } = await this.load(ctx);
    if (!stored.payu) return null;
    const salt = openSecret(stored.payu.salt_enc);
    return salt ? this.payu(stored.payu.merchant_key, salt, stored.payu.env) : null;
  }

  /** The gateway this school collects fees through, or null when none is set up. */
  async activeFor(ctx: TenantContext): Promise<GatewayName | null> {
    const { stored } = await this.load(ctx);
    if (stored.active && stored[stored.active]) return stored.active;
    return stored.cashfree ? 'cashfree' : stored.razorpay ? 'razorpay' : stored.payu ? 'payu' : null;
  }

  /** Masked view for the admin settings screen. Secrets are never returned. */
  async getSettings(ctx: TenantContext) {
    const { stored } = await this.load(ctx);
    return {
      active: await this.activeFor(ctx),
      cashfree: {
        configured: Boolean(stored.cashfree),
        app_id: stored.cashfree?.app_id ?? '',
        secret_masked: stored.cashfree ? maskSecret(openSecret(stored.cashfree.secret_enc) ?? '') : '',
        env: stored.cashfree?.env ?? 'sandbox',
        using_platform_default: false,
      },
      razorpay: {
        configured: Boolean(stored.razorpay),
        key_id: stored.razorpay?.key_id ?? '',
        secret_masked: stored.razorpay ? maskSecret(openSecret(stored.razorpay.secret_enc) ?? '') : '',
        using_platform_default: false,
      },
      payu: {
        configured: Boolean(stored.payu),
        merchant_key: stored.payu?.merchant_key ?? '',
        secret_masked: stored.payu ? maskSecret(openSecret(stored.payu.salt_enc) ?? '') : '',
        env: stored.payu?.env ?? 'test',
        using_platform_default: false,
      },
    };
  }

  async updateSettings(
    ctx: TenantContext,
    input: {
      active?: GatewayName;
      cashfree?: { app_id: string; secret_key?: string; env: 'sandbox' | 'production' };
      razorpay?: { key_id: string; key_secret?: string };
      payu?: { merchant_key: string; salt?: string; env: 'test' | 'production' };
    },
  ) {
    if (!ctx.branchId) {
      throw new ApiException(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', 'Branch context required.');
    }
    const { stored, settings } = await this.load(ctx);
    const next: StoredGateways = { ...stored };

    if (input.cashfree) {
      const secretEnc = input.cashfree.secret_key
        ? sealSecret(input.cashfree.secret_key)
        : stored.cashfree?.secret_enc;
      if (!secretEnc) {
        throw new ApiException(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', 'Cashfree secret key is required.');
      }
      next.cashfree = { app_id: input.cashfree.app_id, secret_enc: secretEnc, env: input.cashfree.env };
    }
    if (input.razorpay) {
      const secretEnc = input.razorpay.key_secret
        ? sealSecret(input.razorpay.key_secret)
        : stored.razorpay?.secret_enc;
      if (!secretEnc) {
        throw new ApiException(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', 'Razorpay key secret is required.');
      }
      next.razorpay = { key_id: input.razorpay.key_id, secret_enc: secretEnc };
    }
    if (input.payu) {
      const saltEnc = input.payu.salt ? sealSecret(input.payu.salt) : stored.payu?.salt_enc;
      if (!saltEnc) {
        throw new ApiException(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', 'PayU salt is required.');
      }
      next.payu = { merchant_key: input.payu.merchant_key, salt_enc: saltEnc, env: input.payu.env };
    }
    if (input.active) {
      if (!next[input.active]) {
        throw new ApiException(
          HttpStatus.BAD_REQUEST,
          'VALIDATION_ERROR',
          `Add ${input.active} credentials before making it active.`,
        );
      }
      next.active = input.active;
    }
    await this.save(ctx, settings, next);
    return this.getSettings(ctx);
  }

  async removeGateway(ctx: TenantContext, provider: GatewayName) {
    const { stored, settings } = await this.load(ctx);
    const next: StoredGateways = { ...stored };
    delete next[provider];
    if (next.active === provider) delete next.active;
    await this.save(ctx, settings, next);
    return this.getSettings(ctx);
  }

  private async save(ctx: TenantContext, settings: Record<string, unknown>, next: StoredGateways) {
    await this.prisma.withTenantContext(ctx, (tx) =>
      tx.branch.update({
        where: { id: ctx.branchId! },
        data: { settings: { ...settings, payment_gateways: next } as object },
      }),
    );
  }

  /** Cheap authenticated call to the provider to confirm the saved credentials work. */
  async testConnection(ctx: TenantContext, provider: GatewayName): Promise<{ ok: boolean; message: string }> {
    try {
      if (provider === 'cashfree') {
        const cf = await this.cashfreeFor(ctx);
        if (!cf) return { ok: false, message: 'Cashfree is not configured.' };
        const res = await fetch(`${cf.baseUrl}/orders/xorbay_connection_check`, {
          headers: { 'x-client-id': cf.appId, 'x-client-secret': cf.secretKey, 'x-api-version': '2023-08-01' },
        });
        // Valid credentials => 404 "order not found"; bad credentials => 401/403.
        if (res.status === 404 || res.ok) return { ok: true, message: `Cashfree credentials are valid (${cf.mode}).` };
        return { ok: false, message: 'Cashfree rejected these credentials. Check the App ID, secret and environment.' };
      }
      if (provider === 'payu') {
        const pu = await this.payuFor(ctx);
        if (!pu) return { ok: false, message: 'PayU is not configured.' };
        const command = 'verify_payment';
        const var1 = 'xorbay_connection_check';
        const hash = createHash('sha512').update(`${pu.merchantKey}|${command}|${var1}|${pu.salt}`).digest('hex');
        const res = await fetch(pu.apiUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ key: pu.merchantKey, command, var1, hash }).toString(),
        });
        const text = await res.text();
        // Valid credentials => "0 out of 1 Transactions Fetched Successfully"; bad => invalid key/hash.
        return res.ok && /transactions? fetched/i.test(text)
          ? { ok: true, message: `PayU credentials are valid (${pu.mode}).` }
          : { ok: false, message: 'PayU rejected these credentials. Check the merchant key, salt and environment.' };
      }
      const rz = await this.razorpayFor(ctx);
      if (!rz) return { ok: false, message: 'Razorpay is not configured.' };
      const res = await fetch('https://api.razorpay.com/v1/orders?count=1', {
        headers: { Authorization: `Basic ${Buffer.from(`${rz.keyId}:${rz.keySecret}`).toString('base64')}` },
      });
      return res.ok
        ? { ok: true, message: 'Razorpay credentials are valid.' }
        : { ok: false, message: 'Razorpay rejected these credentials. Check the Key ID and secret.' };
    } catch {
      return { ok: false, message: 'Could not reach the payment provider. Try again.' };
    }
  }
}
