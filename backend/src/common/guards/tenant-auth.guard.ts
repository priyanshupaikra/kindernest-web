import { CanActivate, ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { FastifyRequest } from 'fastify';
import { PrismaService } from '../../prisma/prisma.service';
import { ApiException } from '../errors/api-error';
import { verifyJwt } from '../security/crypto.util';
import { IS_PUBLIC_KEY } from './public.decorator';

@Injectable()
export class TenantAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest<FastifyRequest>();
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
      return true;
    }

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
        return true;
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
