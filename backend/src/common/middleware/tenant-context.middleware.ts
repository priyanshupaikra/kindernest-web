import { HttpStatus, Injectable, NestMiddleware } from '@nestjs/common';
import { FastifyReply, FastifyRequest } from 'fastify';
import { PrismaService } from '../../prisma/prisma.service';
import { ApiException } from '../errors/api-error';
import { verifyJwt } from '../security/crypto.util';

export interface TenantContext {
  orgId: string;
  branchId: string | null;
  role: string;
  userId: string;
  branchIds: string[];
  ipAddress?: string;
}

declare module 'fastify' {
  interface FastifyRequest {
    tenantContext?: TenantContext;
  }
}

@Injectable()
export class TenantContextMiddleware implements NestMiddleware {
  constructor(private readonly prisma: PrismaService) {}

  async use(req: FastifyRequest, _res: FastifyReply['raw'], next: () => void) {
    const authHeader = req.headers.authorization;
    const requestedBranchHeader = req.headers['x-branch-id'] as string | undefined;
    const ipAddress = req.ip;

    if (authHeader?.startsWith('Bearer ')) {
      const token = authHeader.slice(7).trim();
      const claims = verifyJwt(token);
      if (!claims) {
        throw new ApiException(
          HttpStatus.UNAUTHORIZED,
          'UNAUTHORIZED',
          'Invalid or expired access token.',
        );
      }

      const branchIds = Array.isArray(claims.branch_ids) ? claims.branch_ids : [];
      let effectiveBranchId = claims.branch_id;

      if (requestedBranchHeader && requestedBranchHeader !== claims.branch_id) {
        if (claims.role === 'HQ_SUPER_ADMIN') {
          effectiveBranchId = requestedBranchHeader;
        } else if (branchIds.includes(requestedBranchHeader)) {
          effectiveBranchId = requestedBranchHeader;
        } else {
          await this.auditCrossBranchAttempt(
            claims.org_id,
            claims.branch_id,
            claims.sub,
            claims.role,
            requestedBranchHeader,
            ipAddress,
          );
          throw new ApiException(
            HttpStatus.FORBIDDEN,
            'FORBIDDEN_BRANCH',
            'Cross-branch access is forbidden.',
            { requested_branch_id: requestedBranchHeader },
          );
        }
      }

      req.tenantContext = {
        orgId: claims.org_id,
        branchId: effectiveBranchId,
        role: claims.role,
        userId: claims.sub,
        branchIds,
        ipAddress,
      };
      return next();
    }

    // Non-production header fallback for local testing/scaffolding
    if (process.env.NODE_ENV !== 'production') {
      const orgId = (req.headers['x-org-id'] as string | undefined) ?? null;
      const branchId = requestedBranchHeader ?? null;
      const role = (req.headers['x-role'] as string | undefined) ?? null;
      const userId = (req.headers['x-user-id'] as string | undefined) ?? null;
      const allowedBranchesHeader = req.headers['x-branch-ids'] as string | undefined;
      const branchIds = allowedBranchesHeader
        ? allowedBranchesHeader.split(',').map((s) => s.trim()).filter(Boolean)
        : branchId
          ? [branchId]
          : [];

      if (orgId && role && userId) {
        if (
          branchId &&
          role !== 'HQ_SUPER_ADMIN' &&
          branchIds.length > 0 &&
          !branchIds.includes(branchId)
        ) {
          await this.auditCrossBranchAttempt(
            orgId,
            branchIds[0] ?? null,
            userId,
            role,
            branchId,
            ipAddress,
          );
          throw new ApiException(
            HttpStatus.FORBIDDEN,
            'FORBIDDEN_BRANCH',
            'Cross-branch access is forbidden.',
            { requested_branch_id: branchId },
          );
        }

        req.tenantContext = {
          orgId,
          branchId,
          role,
          userId,
          branchIds,
          ipAddress,
        };
        return next();
      }
    }

    throw new ApiException(
      HttpStatus.UNAUTHORIZED,
      'UNAUTHORIZED',
      'Missing or invalid authentication credentials.',
    );
  }

  private async auditCrossBranchAttempt(
    _orgId: string,
    _branchId: string | null,
    _userId: string,
    _role: string,
    _requestedBranchId: string,
    _ipAddress?: string,
  ) {
    // Audit log table removed
  }
}
