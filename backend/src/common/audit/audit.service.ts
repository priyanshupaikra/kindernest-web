import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { TenantContext } from '../middleware/tenant-context.middleware';

export interface AuditEntryInput {
  entityType: string;
  entityId: string;
  action: string;
  beforeState?: Prisma.InputJsonValue;
  afterState?: Prisma.InputJsonValue;
  reason?: string;
  ipAddress?: string;
  deviceId?: string;
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async logTx(
    _tx: Prisma.TransactionClient,
    _ctx: TenantContext,
    _entry: AuditEntryInput,
  ) {
    return {};
  }

  async log(_ctx: TenantContext, _entry: AuditEntryInput) {
    return {};
  }
}
