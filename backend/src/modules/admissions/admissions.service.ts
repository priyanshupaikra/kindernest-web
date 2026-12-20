import { HttpStatus, Injectable } from '@nestjs/common';
import { InquiryStage, Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../../common/audit/audit.service';
import { ApiException } from '../../common/errors/api-error';
import { TenantContext } from '../../common/middleware/tenant-context.middleware';
import { generateStudentCode } from '../../common/security/crypto.util';
import { PrismaService } from '../../prisma/prisma.service';
import { SubscriptionService } from '../subscription/subscription.service';

@Injectable()
export class AdmissionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly subscriptionService: SubscriptionService,
  ) {}

  async getDashboard(ctx: TenantContext) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const inquiries = await tx.inquiry.findMany({
        where: {
          organizationId: ctx.orgId,
          ...(ctx.branchId ? { branchId: ctx.branchId } : {}),
        },
        orderBy: [{ siblingEnrolled: 'desc' }, { createdAt: 'desc' }],
      });

      const counts: Record<string, number> = {};
      for (const inq of inquiries) {
        counts[inq.stage] = (counts[inq.stage] ?? 0) + 1;
      }

      return {
        kpis: {
          total: inquiries.length,
          by_stage: counts,
        },
        applicants: inquiries,
      };
    });
  }

  async listInquiries(ctx: TenantContext, stage?: string, page = 1, pageSize = 25) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const where: Prisma.InquiryWhereInput = {
        organizationId: ctx.orgId,
        ...(ctx.branchId ? { branchId: ctx.branchId } : {}),
        ...(stage ? { stage: stage as InquiryStage } : {}),
      };

      const [items, total] = await Promise.all([
        tx.inquiry.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
        tx.inquiry.count({ where }),
      ]);

      return { items, total, page, page_size: pageSize };
    });
  }

  async createInquiry(
    ctx: TenantContext,
    input: {
      parent_name: string;
      parent_email?: string;
      parent_phone?: string;
      student_name: string;
      description?: string;
      sibling_enrolled?: boolean;
      desired_start?: string;
    },
  ) {
    if (!ctx.branchId) {
      throw new ApiException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        'Branch context is required to create an inquiry.',
      );
    }

    return this.prisma.withTenantContext(ctx, (tx) =>
      tx.inquiry.create({
        data: {
          organizationId: ctx.orgId,
          branchId: ctx.branchId!,
          parentName: input.parent_name,
          parentEmail: input.parent_email ?? null,
          parentPhone: input.parent_phone ?? null,
          studentName: input.student_name,
          description: input.description ?? null,
          siblingEnrolled: input.sibling_enrolled ?? false,
          desiredStart: input.desired_start ? new Date(input.desired_start) : null,
        },
      }),
    );
  }

  async updateStage(ctx: TenantContext, id: string, stage: InquiryStage) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const existing = await tx.inquiry.findFirst({
        where: {
          id,
          organizationId: ctx.orgId,
          ...(ctx.branchId ? { branchId: ctx.branchId } : {}),
        },
      });
      if (!existing) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Inquiry not found.');
      }

      const updated = await tx.inquiry.update({
        where: { id },
        data: { stage },
      });

      await this.audit.logTx(tx, ctx, {
        entityType: 'inquiry',
        entityId: id,
        action: 'INQUIRY_STAGE_UPDATED',
        beforeState: { stage: existing.stage },
        afterState: { stage },
      });

      return updated;
    });
  }

  async getWaitlist(ctx: TenantContext) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const waitlist = await tx.inquiry.findMany({
        where: {
          organizationId: ctx.orgId,
          ...(ctx.branchId ? { branchId: ctx.branchId } : {}),
          stage: InquiryStage.WAITLISTED,
        },
        orderBy: [{ siblingEnrolled: 'desc' }, { createdAt: 'asc' }],
      });
      return { waitlist };
    });
  }

  async sendOffer(
    ctx: TenantContext,
    input: { inquiry_id: string; start_date: string; program_id?: string },
  ) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const existing = await tx.inquiry.findFirst({
        where: {
          id: input.inquiry_id,
          organizationId: ctx.orgId,
          ...(ctx.branchId ? { branchId: ctx.branchId } : {}),
        },
      });
      if (!existing) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Inquiry not found.');
      }

      const updated = await tx.inquiry.update({
        where: { id: existing.id },
        data: {
          stage: InquiryStage.OFFER_SENT,
          desiredStart: new Date(input.start_date),
        },
      });

      await this.audit.logTx(tx, ctx, {
        entityType: 'inquiry',
        entityId: existing.id,
        action: 'ADMISSIONS_OFFER_SENT',
        afterState: { start_date: input.start_date, program_id: input.program_id ?? null },
      });

      return updated;
    });
  }

  async convertToStudent(
    ctx: TenantContext,
    inquiryId: string,
    input: {
      room_id?: string;
      dob?: string;
      tuition_amount_minor?: number;
      packet_completed: boolean;
    },
  ) {
    await this.subscriptionService.assertSeatAvailable(ctx.orgId, 1);
    if (!input.packet_completed) {
      throw new ApiException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'VALIDATION_ERROR',
        'Enrollment packet must be completed before conversion.',
      );
    }

    return this.prisma.withTenantContext(ctx, async (tx) => {
      const inquiry = await tx.inquiry.findFirst({
        where: {
          id: inquiryId,
          organizationId: ctx.orgId,
          ...(ctx.branchId ? { branchId: ctx.branchId } : {}),
        },
      });
      if (!inquiry) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Inquiry not found.');
      }

      const [firstName, ...rest] = inquiry.studentName.trim().split(/\s+/);
      const lastName = rest.join(' ') || 'Student';

      const student = await tx.student.create({
        data: {
          organizationId: inquiry.organizationId,
          branchId: inquiry.branchId,
          studentCode: generateStudentCode(),
          firstName,
          lastName,
          dob: input.dob ? new Date(input.dob) : new Date('2022-01-01'),
          status: 'ACTIVE',
        },
      });

      if (input.room_id) {
        await tx.roomAssignment.create({
          data: {
            organizationId: inquiry.organizationId,
            branchId: inquiry.branchId,
            studentId: student.id,
            roomId: input.room_id,
          },
        });
      }

      let parentUser = inquiry.parentEmail
        ? await tx.user.findUnique({ where: { email: inquiry.parentEmail } })
        : inquiry.parentPhone
          ? await tx.user.findUnique({ where: { phone: inquiry.parentPhone } })
          : null;
      if (!parentUser) {
        parentUser = await tx.user.create({
          data: {
            email: inquiry.parentEmail ?? null,
            phone: inquiry.parentPhone ?? null,
            fullName: inquiry.parentName,
          },
        });
      }

      await tx.membership.upsert({
        where: {
          userId_organizationId_branchId_role: {
            userId: parentUser.id,
            organizationId: inquiry.organizationId,
            branchId: inquiry.branchId,
            role: 'PARENT',
          },
        },
        update: {},
        create: {
          userId: parentUser.id,
          organizationId: inquiry.organizationId,
          branchId: inquiry.branchId,
          role: 'PARENT',
        },
      });

      await tx.guardianship.upsert({
        where: {
          guardianId_studentId: {
            guardianId: parentUser.id,
            studentId: student.id,
          },
        },
        update: { approvedByAdmin: true, approvedBy: ctx.userId, approvedAt: new Date() },
        create: {
          organizationId: inquiry.organizationId,
          branchId: inquiry.branchId,
          guardianId: parentUser.id,
          studentId: student.id,
          isPrimary: true,
          approvedByAdmin: true,
          approvedBy: ctx.userId,
          approvedAt: new Date(),
        },
      });

      let initialInvoice = null;
      if (input.tuition_amount_minor && input.tuition_amount_minor > 0) {
        const dueDate = new Date();
        dueDate.setUTCDate(dueDate.getUTCDate() + 7);
        const createdInvoice = await tx.invoice.create({
          data: {
            organizationId: inquiry.organizationId,
            branchId: inquiry.branchId,
            studentId: student.id,
            status: 'ISSUED',
            totalMinor: BigInt(input.tuition_amount_minor),
            currency: 'INR',
            dueDate,
            lines: {
              create: {
                description: 'Initial Enrollment Tuition',
                amountMinor: BigInt(input.tuition_amount_minor),
              },
            },
          },
        });
        await tx.ledgerEntry.create({
          data: {
            organizationId: inquiry.organizationId,
            branchId: inquiry.branchId,
            invoiceId: createdInvoice.id,
            payerId: parentUser.id,
            entryType: 'DEBIT',
            amountMinor: BigInt(input.tuition_amount_minor),
            currency: 'INR',
            reason: 'Enrollment initial invoice',
          },
        });
        initialInvoice = {
          id: createdInvoice.id,
          total_minor: Number(createdInvoice.totalMinor),
          status: createdInvoice.status,
        };
      }

      await tx.inquiry.update({
        where: { id: inquiry.id },
        data: { stage: InquiryStage.ENROLLED },
      });

      await this.audit.logTx(tx, ctx, {
        entityType: 'student',
        entityId: student.id,
        action: 'ADMISSIONS_CONVERTED',
        afterState: { inquiry_id: inquiry.id, student_id: student.id },
      });

      return { student, initial_invoice: initialInvoice };
    });
  }

  async listPackets(ctx: TenantContext) {
    if (!ctx.branchId) return { packets: [] };
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const branch = await tx.branch.findUnique({
        where: { id: ctx.branchId! },
        select: { settings: true },
      });
      const settings = (branch?.settings ?? {}) as Record<string, unknown>;
      return { packets: Array.isArray(settings.packets) ? settings.packets : [] };
    });
  }

  async createPacket(
    ctx: TenantContext,
    input: { title: string; fields: string[]; required: boolean },
  ) {
    if (!ctx.branchId) {
      throw new ApiException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        'Branch context is required.',
      );
    }

    return this.prisma.withTenantContext(ctx, async (tx) => {
      const branch = await tx.branch.findUnique({ where: { id: ctx.branchId! } });
      if (!branch) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Branch not found.');
      }

      const settings = (branch.settings ?? {}) as Record<string, unknown>;
      const existingPackets = Array.isArray(settings.packets) ? settings.packets : [];
      const packet = {
        id: randomUUID(),
        title: input.title,
        fields: input.fields,
        required: input.required,
        created_at: new Date().toISOString(),
      };

      await tx.branch.update({
        where: { id: branch.id },
        data: {
          settings: {
            ...settings,
            packets: [...existingPackets, packet],
          } as Prisma.InputJsonValue,
        },
      });

      return packet;
    });
  }
}
