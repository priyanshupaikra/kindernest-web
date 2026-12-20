import { CanActivate, ExecutionContext, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { timingSafeEqual } from 'crypto';
import { FastifyRequest } from 'fastify';
import { ApiException } from '../../common/errors/api-error';
import { legacyAuthAccepted } from '../../common/security/signed-request';

/**
 * Authenticates calls FROM the Notification Service TO this backend.
 *
 * The notification service always sends the shared secret header
 * (x-erp-callback-secret on deliveries, x-notification-resolver-secret on
 * recipient lookups); it may additionally send an XB1 signature. This guard
 * checks the shared secret with a constant-time compare. Fails closed: with no
 * secret configured, nothing is accepted.
 */
@Injectable()
export class NotificationIntegrationAuthGuard implements CanActivate {
  private readonly logger = new Logger(NotificationIntegrationAuthGuard.name);

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<FastifyRequest>();
    const isResolver = req.url.includes('/recipients');
    const expected = (
      (isResolver
        ? process.env.ERP_RECIPIENT_RESOLVER_SECRET || process.env.ERP_CALLBACK_SECRET
        : process.env.ERP_CALLBACK_SECRET) ?? ''
    ).trim();
    const header = isResolver ? 'x-notification-resolver-secret' : 'x-erp-callback-secret';
    const raw = req.headers[header];
    const provided = (Array.isArray(raw) ? raw[0] : raw) ?? '';

    const ok =
      expected.length > 0 &&
      legacyAuthAccepted() &&
      provided.length === expected.length &&
      timingSafeEqual(Buffer.from(provided), Buffer.from(expected));

    if (!ok) {
      this.logger.warn(`Rejected notification-integration call to ${req.url}`);
      throw new ApiException(HttpStatus.UNAUTHORIZED, 'UNAUTHORIZED', 'Integration authentication failed.');
    }
    return true;
  }
}
