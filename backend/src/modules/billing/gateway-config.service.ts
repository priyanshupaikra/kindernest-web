import { HttpStatus, Injectable } from '@nestjs/common';
import { ApiException } from '../../common/errors/api-error';
import { TenantContext } from '../../common/middleware/tenant-context.middleware';
import { maskSecret, openSecret, sealSecret } from '../../common/security/secret-box';
import { PrismaService } from '../../prisma/prisma.service';

export type GatewayName = 'cashfree' | 'razorpay';

interface StoredGateways {
  active?: GatewayName;
  cashfree?: { app_id: string; secret_enc: string; env: 'sandbox' | 'production' };
  razorpay?: { key_id: string; secret_enc: string };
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

/**
 * Per-school payment gateway credentials (so fees land in the SCHOOL's own account), kept in
 * `branches.settings.payment_gateways` with secrets encrypted at rest. Falls back to the
 * platform-wide env credentials when a school hasn't configured its own.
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

  private envCashfree(): ResolvedCashfree | null {
    const appId = process.env.CASHFREE_APP_ID?.trim();
    const secretKey = process.env.CASHFREE_SECRET_KEY?.trim();
    if (!appId || !secretKey) return null;
    const isProd = process.env.CASHFREE_ENV?.trim().toLowerCase() === 'production' && !appId.startsWith('TEST');
    return this.cashfree(appId, secretKey, isProd ? 'production' : 'sandbox');
  }

  private cashfree(appId: string, secretKey: string, mode: 'sandbox' | 'production'): ResolvedCashfree {
    return {
      appId,
      secretKey,
      mode,
      baseUrl: mode === 'production' ? 'https://api.cashfree.com/pg' : 'https://sandbox.cashfree.com/pg',
    };
  }

  private envRazorpay(): ResolvedRazorpay | null {
    const keyId = process.env.RAZORPAY_KEY_ID?.trim();
    const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim();
    return keyId && keySecret ? { keyId, keySecret } : null;
  }

  async cashfreeFor(ctx: TenantContext): Promise<ResolvedCashfree | null> {
    const { stored } = await this.load(ctx);
    if (stored.cashfree) {
      const secret = openSecret(stored.cashfree.secret_enc);
      if (secret) return this.cashfree(stored.cashfree.app_id, secret, stored.cashfree.env);
    }
    return this.envCashfree();
  }

  async razorpayFor(ctx: TenantContext): Promise<ResolvedRazorpay | null> {
    const { stored } = await this.load(ctx);
    if (stored.razorpay) {
      const secret = openSecret(stored.razorpay.secret_enc);
      if (secret) return { keyId: stored.razorpay.key_id, keySecret: secret };
    }
    return this.envRazorpay();
  }

  async activeFor(ctx: TenantContext): Promise<GatewayName> {
    const { stored } = await this.load(ctx);
    const hasCf = Boolean(stored.cashfree) || Boolean(this.envCashfree());
    const hasRz = Boolean(stored.razorpay) || Boolean(this.envRazorpay());
    if (stored.active === 'cashfree' && hasCf) return 'cashfree';
    if (stored.active === 'razorpay' && hasRz) return 'razorpay';
    const raw = process.env.PAYMENT_GATEWAY?.trim().toLowerCase();
    if (raw === 'cashfree' && hasCf) return 'cashfree';
    if (raw === 'razorpay' && hasRz) return 'razorpay';
    if (stored.cashfree) return 'cashfree';
    if (stored.razorpay) return 'razorpay';
    return hasCf ? 'cashfree' : 'razorpay';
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
        using_platform_default: !stored.cashfree && Boolean(this.envCashfree()),
      },
      razorpay: {
        configured: Boolean(stored.razorpay),
        key_id: stored.razorpay?.key_id ?? '',
        secret_masked: stored.razorpay ? maskSecret(openSecret(stored.razorpay.secret_enc) ?? '') : '',
        using_platform_default: !stored.razorpay && Boolean(this.envRazorpay()),
      },
    };
  }

  async updateSettings(
    ctx: TenantContext,
    input: {
      active?: GatewayName;
      cashfree?: { app_id: string; secret_key?: string; env: 'sandbox' | 'production' };
      razorpay?: { key_id: string; key_secret?: string };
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
    if (input.active) {
      if (!next[input.active] && !(input.active === 'cashfree' ? this.envCashfree() : this.envRazorpay())) {
        throw new ApiException(
          HttpStatus.BAD_REQUEST,
          'VALIDATION_ERROR',
          `Add ${input.active === 'cashfree' ? 'Cashfree' : 'Razorpay'} credentials before making it active.`,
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
