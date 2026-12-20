import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { FastifyRequest } from 'fastify';
import { IS_PUBLIC_KEY } from '../../common/guards/public.decorator';
import { SubscriptionService } from './subscription.service';

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

@Injectable()
export class SubscriptionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly subscriptionService: SubscriptionService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest<FastifyRequest>();
    if (READ_METHODS.has(req.method.toUpperCase())) {
      return true;
    }

    const url = req.url ?? '';
    if (
      url.startsWith('/api/v1/auth') ||
      url.startsWith('/api/v1/health') ||
      url.startsWith('/api/v1/super-admin') ||
      url.startsWith('/api/v1/webhooks') ||
      url.startsWith('/api/v1/subscription/checkout') ||
      url.startsWith('/api/v1/subscription/verify') ||
      url.startsWith('/api/v1/subscription/validate-coupon')
    ) {
      return true;
    }

    const ctx = req.tenantContext;
    if (!ctx || !ctx.orgId) {
      return true;
    }

    await this.subscriptionService.assertCanWrite(ctx.orgId, ctx.role);
    return true;
  }
}
