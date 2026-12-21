import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomInt, randomUUID } from 'node:crypto';
import { AuditService } from '../../common/audit/audit.service';
import { ApiException } from '../../common/errors/api-error';
import { TenantContext } from '../../common/middleware/tenant-context.middleware';
import { generateClassCode, generateStudentCode, hashSecret, signJwt } from '../../common/security/crypto.util';
import { StorageService } from '../../common/storage/storage.service';
import { PrismaService } from '../../prisma/prisma.service';
import { SubscriptionService } from '../subscription/subscription.service';

export interface ClassFeeItem {
  id: string;
  title: string;
  description?: string;
  category: 'ACTIVITY' | 'SUBJECT' | 'TUITION';
  amount_minor: number;
  frequency: 'MONTHLY' | 'TERM' | 'ONE_TIME';
}

export interface ScheduleSlot {
  id: string;
  day: 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat';
  time: string;
  end_time?: string;
  block: string;
  room_id?: string | null;
  room: string;
}

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly subscriptionService: SubscriptionService,
    private readonly storage?: StorageService,
  ) {}

  async getActivitiesSummary(ctx: TenantContext, dateParam?: string) {
    const targetDate = dateParam ? new Date(dateParam) : new Date();
    const start = new Date(targetDate);
    start.setUTCHours(0, 0, 0, 0);
    const end = new Date(start);
    end.setUTCDate(end.getUTCDate() + 1);

    return this.prisma.withTenantContext(ctx, async (tx) => {
      const activities = await tx.activity.findMany({
        where: {
          organizationId: ctx.orgId,
          ...(ctx.branchId ? { branchId: ctx.branchId } : {}),
          deletedAt: null,
          occurredAt: { gte: start, lt: end },
        },
        select: { roomId: true, type: true },
      });

      const byRoom: Record<string, Record<string, number>> = {};
      const totals: Record<string, number> = {};

      for (const act of activities) {
        if (!byRoom[act.roomId]) byRoom[act.roomId] = {};
        byRoom[act.roomId][act.type] = (byRoom[act.roomId][act.type] ?? 0) + 1;
        totals[act.type] = (totals[act.type] ?? 0) + 1;
      }

      return {
        date: start.toISOString().slice(0, 10),
        total_count: activities.length,
        by_type: totals,
        by_room: byRoom,
      };
    });
  }

  async getUpcomingBirthdays(ctx: TenantContext, days = 14) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const students = await tx.student.findMany({
        where: {
          organizationId: ctx.orgId,
          ...(ctx.branchId ? { branchId: ctx.branchId } : {}),
          status: 'ACTIVE',
        },
        select: { id: true, firstName: true, lastName: true, dob: true, branchId: true },
      });

      const now = new Date();
      const upcoming = students
        .map((s) => {
          const nextBday = new Date(
            Date.UTC(now.getUTCFullYear(), s.dob.getUTCMonth(), s.dob.getUTCDate()),
          );
          if (nextBday < new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))) {
            nextBday.setUTCFullYear(nextBday.getUTCFullYear() + 1);
          }
          const diffDays = Math.round(
            (nextBday.getTime() - now.getTime()) / (1000 * 60 * 60 * 24),
          );
          return {
            student_id: s.id,
            first_name: s.firstName,
            last_name: s.lastName,
            dob: s.dob.toISOString().slice(0, 10),
            days_until: diffDays,
          };
        })
        .filter((s) => s.days_until >= 0 && s.days_until <= days)
        .sort((a, b) => a.days_until - b.days_until);

      return { days, birthdays: upcoming };
    });
  }

  async listRooms(ctx: TenantContext) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const rooms = await tx.room.findMany({
        where: {
          organizationId: ctx.orgId,
          ...(ctx.branchId ? { branchId: ctx.branchId } : {}),
        },
        orderBy: { name: 'asc' },
      });
      return {
        rooms: rooms.map((r) => this.serializeRoom(r)),
      };
    });
  }

  async createRoom(
    ctx: TenantContext,
    input: {
      name: string;
      age_band: string;
      capacity?: number;
      max_ratio?: number;
      base_fee_minor?: number;
      fee_items?: Array<Omit<ClassFeeItem, 'id'> & { id?: string }>;
    },
  ) {
    if (!ctx.branchId) {
      throw new ApiException(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', 'Branch context required.');
    }

    await this.subscriptionService.assertSeatAvailable(ctx.orgId, 1);
    const feeItems: ClassFeeItem[] = (input.fee_items ?? []).map((item) => ({
      id: item.id || randomUUID(),
      title: item.title,
      ...(item.description !== undefined ? { description: item.description } : {}),
      category: item.category,
      amount_minor: item.amount_minor,
      frequency: item.frequency,
    }));

    return this.prisma.withTenantContext(ctx, async (tx) => {
      const room = await tx.room.create({
        data: {
          organizationId: ctx.orgId,
          branchId: ctx.branchId!,
          name: input.name,
          classCode: generateClassCode(),
          ageBand: input.age_band,
          capacity: input.capacity ?? 12,
          maxRatio: input.max_ratio ?? 6,
          baseFeeMinor: BigInt(input.base_fee_minor ?? 0),
          feeItems: feeItems as unknown as Prisma.InputJsonValue,
        },
      });
      await this.audit.logTx(tx, ctx, {
        entityType: 'room',
        entityId: room.id,
        action: 'CLASS_CREATED',
        afterState: {
          name: room.name,
          class_code: room.classCode,
          base_fee_minor: Number(room.baseFeeMinor),
          fee_items_count: feeItems.length,
        },
      });
      return this.serializeRoom(room);
    });
  }

  async updateRoomFees(
    ctx: TenantContext,
    roomId: string,
    input: {
      base_fee_minor: number;
      fee_items: Array<Omit<ClassFeeItem, 'id'> & { id?: string }>;
    },
  ) {
    const feeItems: ClassFeeItem[] = input.fee_items.map((item) => ({
      id: item.id || randomUUID(),
      title: item.title,
      ...(item.description !== undefined ? { description: item.description } : {}),
      category: item.category,
      amount_minor: item.amount_minor,
      frequency: item.frequency,
    }));

    return this.prisma.withTenantContext(ctx, async (tx) => {
      const existing = await tx.room.findFirst({
        where: { id: roomId, organizationId: ctx.orgId },
      });
      if (!existing) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Class not found.');
      }

      const updated = await tx.room.update({
        where: { id: roomId },
        data: {
          baseFeeMinor: BigInt(input.base_fee_minor),
          feeItems: feeItems as unknown as Prisma.InputJsonValue,
        },
      });

      const totalFeeMinor =
        input.base_fee_minor +
        feeItems.reduce((sum, i) => sum + (Number(i.amount_minor) || 0), 0);

      if (totalFeeMinor > 0) {
        const assignments = await tx.roomAssignment.findMany({
          where: { roomId, organizationId: ctx.orgId, assignedTo: null },
          select: { studentId: true },
        });
        const now = new Date();
        const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
        const monthEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0));
        const lineData = [
          ...(input.base_fee_minor > 0
            ? [{ description: `${updated.name} — Base Room Tuition`, amountMinor: BigInt(input.base_fee_minor) }]
            : []),
          ...feeItems
            .filter((i) => i.amount_minor > 0)
            .map((i) => ({ description: i.title, amountMinor: BigInt(i.amount_minor) })),
        ];

        for (const a of assignments) {
          const openInv = await tx.invoice.findFirst({
            where: {
              organizationId: ctx.orgId,
              studentId: a.studentId,
              status: { in: ['ISSUED', 'PARTIALLY_PAID', 'OVERDUE'] },
            },
            include: { payments: true },
            orderBy: { createdAt: 'desc' },
          });

          if (!openInv) {
            const hasPaidThisMonth = await tx.invoice.findFirst({
              where: {
                organizationId: ctx.orgId,
                studentId: a.studentId,
                status: 'PAID',
                createdAt: { gte: monthStart },
              },
            });
            if (!hasPaidThisMonth) {
              await tx.invoice.create({
                data: {
                  organizationId: ctx.orgId,
                  branchId: updated.branchId,
                  studentId: a.studentId,
                  status: 'ISSUED',
                  totalMinor: BigInt(totalFeeMinor),
                  currency: 'INR',
                  dueDate: monthEnd,
                  lines: { create: lineData },
                },
              });
            }
          } else if (
            openInv.status === 'ISSUED' &&
            openInv.payments.length === 0 &&
            Number(openInv.totalMinor) !== totalFeeMinor
          ) {
            await tx.invoiceLine.deleteMany({ where: { invoiceId: openInv.id } });
            await tx.invoice.update({
              where: { id: openInv.id },
              data: {
                totalMinor: BigInt(totalFeeMinor),
                lines: { create: lineData },
              },
            });
          }
        }
      }

      await this.audit.logTx(tx, ctx, {
        entityType: 'room',
        entityId: roomId,
        action: 'CLASS_FEES_UPDATED',
        afterState: {
          base_fee_minor: input.base_fee_minor,
          fee_items: feeItems as unknown as Prisma.InputJsonValue,
        },
      });

      return this.serializeRoom(updated);
    });
  }

  private serializeRoom(r: {
    id: string;
    name: string;
    classCode: string | null;
    ageBand: string;
    capacity: number;
    maxRatio: number;
    baseFeeMinor: bigint;
    feeItems: Prisma.JsonValue;
  }) {
    const items = Array.isArray(r.feeItems) ? (r.feeItems as unknown as ClassFeeItem[]) : [];
    const baseMinor = Number(r.baseFeeMinor);
    const itemsMinor = items.reduce((sum, i) => sum + (Number(i.amount_minor) || 0), 0);
    return {
      id: r.id,
      name: r.name,
      class_code: r.classCode,
      age_band: r.ageBand,
      capacity: r.capacity,
      max_ratio: r.maxRatio,
      base_fee_minor: baseMinor,
      fee_items: items,
      total_fee_minor: baseMinor + itemsMinor,
    };
  }

  async listGuardianRequests(ctx: TenantContext) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const pending = await tx.guardianship.findMany({
        where: {
          organizationId: ctx.orgId,
          ...(ctx.branchId ? { branchId: ctx.branchId } : {}),
          approvedByAdmin: false,
        },
        include: {
          guardian: { select: { id: true, fullName: true, email: true } },
          student: { select: { id: true, firstName: true, lastName: true, studentCode: true } },
        },
      });
      return {
        requests: pending.map((g) => ({
          id: g.id,
          relation: g.relation,
          guardian_name: g.guardian.fullName,
          guardian_email: g.guardian.email,
          student_id: g.student.id,
          student_name: `${g.student.firstName} ${g.student.lastName}`,
          student_code: g.student.studentCode,
        })),
      };
    });
  }

  async approveGuardianRequest(ctx: TenantContext, id: string) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const existing = await tx.guardianship.findFirst({
        where: { id, organizationId: ctx.orgId },
      });
      if (!existing) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Parent request not found.');
      }
      const updated = await tx.guardianship.update({
        where: { id },
        data: {
          approvedByAdmin: true,
          approvedBy: ctx.userId,
          approvedAt: new Date(),
        },
      });
      await this.audit.logTx(tx, ctx, {
        entityType: 'guardianship',
        entityId: id,
        action: 'GUARDIAN_LINK_APPROVED',
        afterState: { guardian_id: existing.guardianId, student_id: existing.studentId, relation: existing.relation },
      });
      return updated;
    });
  }

  async rejectGuardianRequest(ctx: TenantContext, id: string) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const existing = await tx.guardianship.findFirst({
        where: { id, organizationId: ctx.orgId },
      });
      if (!existing) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Parent request not found.');
      }
      await tx.guardianship.delete({ where: { id } });
      await this.audit.logTx(tx, ctx, {
        entityType: 'guardianship',
        entityId: id,
        action: 'GUARDIAN_LINK_REJECTED',
        beforeState: { guardian_id: existing.guardianId, student_id: existing.studentId },
      });
      return { status: 'REJECTED', id };
    });
  }

  async listStudentsWithParents(ctx: TenantContext) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const students = await tx.student.findMany({
        where: {
          organizationId: ctx.orgId,
          ...(ctx.branchId ? { branchId: ctx.branchId } : {}),
        },
        include: {
          allergies: true,
          roomAssignments: {
            where: { assignedTo: null },
            include: { room: { select: { id: true, name: true, classCode: true } } },
          },
          guardianships: {
            include: {
              guardian: { select: { id: true, fullName: true, email: true, phone: true } },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
      });

      return {
        students: students.map((s) => ({
          id: s.id,
          student_code: s.studentCode,
          first_name: s.firstName,
          last_name: s.lastName,
          dob: s.dob.toISOString().slice(0, 10),
          admission_date: s.createdAt.toISOString().slice(0, 10),
          status: s.status,
          interests: s.interests,
          hobbies: s.hobbies,
          admin_notes: s.adminNotes ?? '',
          room: s.roomAssignments[0]?.room
            ? {
                id: s.roomAssignments[0].room.id,
                name: s.roomAssignments[0].room.name,
                class_code: s.roomAssignments[0].room.classCode,
              }
            : null,
          allergens: s.allergies.flatMap((a) => a.allergens),
          guardian_count: s.guardianships.length,
          parents: s.guardianships.map((g) => ({
            guardianship_id: g.id,
            guardian_id: g.guardian.id,
            full_name: g.guardian.fullName,
            email: g.guardian.email,
            phone: g.guardian.phone,
            relation: g.relation,
            is_primary: g.isPrimary,
            can_pay: g.canPay,
            can_pickup: g.canPickup,
            approved_by_admin: g.approvedByAdmin,
          })),
        })),
      };
    });
  }

  async createStudent(
    ctx: TenantContext,
    input: {
      first_name: string;
      last_name: string;
      dob: string;
      room_id?: string;
      allergens?: string[];
    },
  ) {
    if (!ctx.branchId) {
      throw new ApiException(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', 'Branch context required.');
    }

    await this.subscriptionService.assertSeatAvailable(ctx.orgId, 1);

    return this.prisma.withTenantContext(ctx, async (tx) => {
      const student = await tx.student.create({
        data: {
          organizationId: ctx.orgId,
          branchId: ctx.branchId!,
          studentCode: generateStudentCode(),
          firstName: input.first_name,
          lastName: input.last_name,
          dob: new Date(input.dob),
          status: 'ACTIVE',
        },
      });

      if (input.room_id) {
        await tx.roomAssignment.create({
          data: {
            organizationId: ctx.orgId,
            branchId: ctx.branchId!,
            studentId: student.id,
            roomId: input.room_id,
          },
        });
      }

      if (input.allergens && input.allergens.length > 0) {
        await tx.allergy.create({
          data: {
            organizationId: ctx.orgId,
            branchId: ctx.branchId!,
            studentId: student.id,
            allergens: input.allergens,
          },
        });
      }

      await this.audit.logTx(tx, ctx, {
        entityType: 'student',
        entityId: student.id,
        action: 'STUDENT_CREATED_BY_ADMIN',
        afterState: { student_code: student.studentCode, name: `${student.firstName} ${student.lastName}` },
      });

      return {
        id: student.id,
        student_code: student.studentCode,
        first_name: student.firstName,
        last_name: student.lastName,
      };
    });
  }

  async updateStudent(
    ctx: TenantContext,
    studentId: string,
    input: {
      first_name?: string;
      last_name?: string;
      dob?: string;
      admission_date?: string;
      status?: 'PROSPECT' | 'WAITLISTED' | 'ACTIVE' | 'SUSPENDED' | 'INACTIVE' | 'WITHDRAWN';
      room_id?: string;
      allergens?: string[];
      interests?: string[];
      hobbies?: string[];
      admin_notes?: string;
    },
  ) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const existing = await tx.student.findFirst({
        where: { id: studentId, organizationId: ctx.orgId },
      });
      if (!existing) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Student not found.');
      }
      if (ctx.branchId && existing.branchId !== ctx.branchId) {
        throw new ApiException(HttpStatus.FORBIDDEN, 'FORBIDDEN_BRANCH', 'Cannot access student from another branch.');
      }

      const updated = await tx.student.update({
        where: { id: studentId },
        data: {
          ...(input.first_name ? { firstName: input.first_name } : {}),
          ...(input.last_name ? { lastName: input.last_name } : {}),
          ...(input.dob ? { dob: new Date(`${input.dob}T00:00:00.000Z`) } : {}),
          ...(input.admission_date
            ? { createdAt: new Date(`${input.admission_date}T00:00:00.000Z`) }
            : {}),
          ...(input.status ? { status: input.status } : {}),
          ...(input.interests !== undefined ? { interests: input.interests } : {}),
          ...(input.hobbies !== undefined ? { hobbies: input.hobbies } : {}),
          ...(input.admin_notes !== undefined ? { adminNotes: input.admin_notes } : {}),
        },
      });

      if (input.room_id) {
        await tx.roomAssignment.updateMany({
          where: { studentId, assignedTo: null },
          data: { assignedTo: new Date() },
        });
        await tx.roomAssignment.create({
          data: {
            organizationId: ctx.orgId,
            branchId: existing.branchId,
            studentId,
            roomId: input.room_id,
          },
        });
      }

      if (input.allergens) {
        const existingAllergy = await tx.allergy.findFirst({ where: { studentId } });
        if (existingAllergy) {
          await tx.allergy.update({
            where: { id: existingAllergy.id },
            data: { allergens: input.allergens, version: existingAllergy.version + 1 },
          });
        } else if (input.allergens.length > 0) {
          await tx.allergy.create({
            data: {
              organizationId: ctx.orgId,
              branchId: existing.branchId,
              studentId,
              allergens: input.allergens,
            },
          });
        }
      }

      if (input.status && input.status !== existing.status) {
        await this.audit.logTx(tx, ctx, {
          entityType: 'student',
          entityId: studentId,
          action: 'STUDENT_STATUS_UPDATED',
          beforeState: { status: existing.status },
          afterState: { status: input.status },
        });
      }

      return updated;
    });
  }

  async deleteStudent(ctx: TenantContext, studentId: string) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const existing = await tx.student.findFirst({
        where: { id: studentId, organizationId: ctx.orgId },
      });
      if (!existing) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Student not found.');
      }
      if (ctx.branchId && existing.branchId !== ctx.branchId) {
        throw new ApiException(HttpStatus.FORBIDDEN, 'FORBIDDEN_BRANCH', 'Cannot access student from another branch.');
      }

      const paymentCount = await tx.payment.count({
        where: { organizationId: ctx.orgId, invoice: { studentId } },
      });
      if (paymentCount > 0) {
        throw new ApiException(
          HttpStatus.CONFLICT,
          'VALIDATION_ERROR',
          'Cannot delete a student with recorded payments. Suspend or deactivate instead.',
        );
      }

      const invoices = await tx.invoice.findMany({
        where: { organizationId: ctx.orgId, studentId },
        select: { id: true },
      });
      const invoiceIds = invoices.map((inv) => inv.id);
      if (invoiceIds.length > 0) {
        await tx.autopayAttempt.deleteMany({ where: { invoiceId: { in: invoiceIds } } });
        await tx.invoiceLine.deleteMany({ where: { invoiceId: { in: invoiceIds } } });
        await tx.invoice.deleteMany({ where: { id: { in: invoiceIds } } });
      }

      await tx.roomAssignment.deleteMany({ where: { organizationId: ctx.orgId, studentId } });
      await tx.allergy.deleteMany({ where: { organizationId: ctx.orgId, studentId } });
      await tx.immunization.deleteMany({ where: { organizationId: ctx.orgId, studentId } });
      await tx.approvedPickup.deleteMany({ where: { organizationId: ctx.orgId, studentId } });
      await tx.guardianship.deleteMany({ where: { organizationId: ctx.orgId, studentId } });

      const acts = await tx.activity.findMany({
        where: { organizationId: ctx.orgId, studentId },
        select: { id: true },
      });
      if (acts.length > 0) {
        await tx.activityMedia.deleteMany({
          where: { activityId: { in: acts.map((a) => a.id) } },
        });
      }
      await tx.activity.deleteMany({ where: { organizationId: ctx.orgId, studentId } });

      const studentThreads = await tx.thread.findMany({
        where: { organizationId: ctx.orgId, studentId },
        select: { id: true },
      });
      if (studentThreads.length > 0) {
        await tx.message.deleteMany({
          where: { threadId: { in: studentThreads.map((t) => t.id) } },
        });
        await tx.thread.deleteMany({
          where: { id: { in: studentThreads.map((t) => t.id) } },
        });
      }

      await tx.attendanceEvent.deleteMany({ where: { organizationId: ctx.orgId, studentId } });
      await tx.student.delete({ where: { id: studentId } });

      await this.audit.logTx(tx, ctx, {
        entityType: 'student',
        entityId: studentId,
        action: 'STUDENT_DELETED_BY_ADMIN',
        beforeState: {
          student_code: existing.studentCode,
          name: `${existing.firstName} ${existing.lastName}`,
          status: existing.status,
        },
      });

      return { deleted: true, id: studentId };
    });
  }

  async linkParentToStudent(
    ctx: TenantContext,
    studentId: string,
    input: {
      email: string;
      phone?: string;
      full_name?: string;
      password?: string;
      relation: 'FATHER' | 'MOTHER' | 'GUARDIAN';
      can_pay?: boolean;
      can_pickup?: boolean;
    },
  ) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const student = await tx.student.findFirst({
        where: { id: studentId, organizationId: ctx.orgId },
      });
      if (!student) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Student not found.');
      }

      let parentUser = await tx.user.findUnique({ where: { email: input.email.trim() } });
      let generatedPassword: string | null = null;
      if (!parentUser) {
        generatedPassword = input.password || `Xorb#${randomInt(100000, 999999)}`;
        parentUser = await tx.user.create({
          data: {
            email: input.email.trim(),
            phone: input.phone?.trim() || null,
            fullName: input.full_name?.trim() || input.email.split('@')[0],
            passwordHash: hashSecret(generatedPassword),
          },
        });
      } else if (input.phone?.trim() && !parentUser.phone) {
        parentUser = await tx.user.update({
          where: { id: parentUser.id },
          data: { phone: input.phone.trim() },
        });
      }

      await tx.membership.upsert({
        where: {
          userId_organizationId_branchId_role: {
            userId: parentUser.id,
            organizationId: ctx.orgId,
            branchId: student.branchId,
            role: 'PARENT',
          },
        },
        update: {},
        create: {
          userId: parentUser.id,
          organizationId: ctx.orgId,
          branchId: student.branchId,
          role: 'PARENT',
        },
      });

      const link = await tx.guardianship.upsert({
        where: {
          guardianId_studentId: {
            guardianId: parentUser.id,
            studentId: student.id,
          },
        },
        update: {
          relation: input.relation,
          canPay: input.can_pay ?? true,
          canPickup: input.can_pickup ?? true,
          approvedByAdmin: true,
          approvedBy: ctx.userId,
          approvedAt: new Date(),
        },
        create: {
          organizationId: ctx.orgId,
          branchId: student.branchId,
          guardianId: parentUser.id,
          studentId: student.id,
          relation: input.relation,
          canPay: input.can_pay ?? true,
          canPickup: input.can_pickup ?? true,
          approvedByAdmin: true,
          approvedBy: ctx.userId,
          approvedAt: new Date(),
        },
      });

      await this.audit.logTx(tx, ctx, {
        entityType: 'guardianship',
        entityId: link.id,
        action: 'PARENT_LINKED_BY_ADMIN',
        afterState: { student_id: student.id, parent_email: parentUser.email, relation: input.relation },
      });

      return {
        ...link,
        generated_credentials: generatedPassword
          ? {
              full_name: parentUser.fullName,
              relation: input.relation,
              email: parentUser.email,
              phone: parentUser.phone,
              temporary_password: generatedPassword,
            }
          : null,
      };
    });
  }

  async unlinkParentFromStudent(ctx: TenantContext, studentId: string, guardianshipId: string) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const existing = await tx.guardianship.findFirst({
        where: { id: guardianshipId, studentId, organizationId: ctx.orgId },
      });
      if (!existing) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Parent link not found.');
      }
      await tx.guardianship.delete({ where: { id: guardianshipId } });
      await this.audit.logTx(tx, ctx, {
        entityType: 'guardianship',
        entityId: guardianshipId,
        action: 'PARENT_UNLINKED_BY_ADMIN',
      });
      return { status: 'UNLINKED', id: guardianshipId };
    });
  }

  async updateParentContact(
    ctx: TenantContext,
    studentId: string,
    guardianshipId: string,
    input: {
      full_name?: string;
      email?: string;
      phone?: string;
      relation?: 'FATHER' | 'MOTHER' | 'GUARDIAN';
    },
  ) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const existing = await tx.guardianship.findFirst({
        where: { id: guardianshipId, studentId, organizationId: ctx.orgId },
        include: { guardian: true },
      });
      if (!existing) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Parent link not found.');
      }

      if (input.full_name !== undefined || input.email !== undefined || input.phone !== undefined) {
        await tx.user.update({
          where: { id: existing.guardianId },
          data: {
            ...(input.full_name !== undefined ? { fullName: input.full_name.trim() } : {}),
            ...(input.email !== undefined ? { email: input.email.trim().toLowerCase() } : {}),
            ...(input.phone !== undefined ? { phone: input.phone.trim() } : {}),
          },
        });
      }

      if (input.relation !== undefined) {
        await tx.guardianship.update({
          where: { id: guardianshipId },
          data: { relation: input.relation },
        });
      }

      await this.audit.logTx(tx, ctx, {
        entityType: 'guardianship',
        entityId: guardianshipId,
        action: 'PARENT_CONTACT_UPDATED_BY_ADMIN',
        afterState: input,
      });

      return { status: 'UPDATED', id: guardianshipId };
    });
  }

  async generateParentCredentials(ctx: TenantContext, studentId: string, guardianshipId: string) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const existing = await tx.guardianship.findFirst({
        where: { id: guardianshipId, studentId, organizationId: ctx.orgId },
        include: { guardian: true },
      });
      if (!existing) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Parent link not found.');
      }

      const temporaryPassword = `Xorb#${randomInt(100000, 999999)}`;
      await tx.user.update({
        where: { id: existing.guardianId },
        data: { passwordHash: hashSecret(temporaryPassword) },
      });

      await this.audit.logTx(tx, ctx, {
        entityType: 'guardianship',
        entityId: guardianshipId,
        action: 'PARENT_CREDENTIALS_GENERATED',
        afterState: { guardian_id: existing.guardianId, relation: existing.relation },
      });

      return {
        guardianship_id: guardianshipId,
        full_name: existing.guardian.fullName,
        relation: existing.relation,
        email: existing.guardian.email,
        phone: existing.guardian.phone,
        temporary_password: temporaryPassword,
      };
    });
  }

  async listCalendarEvents(ctx: TenantContext) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const events = await tx.calendarEvent.findMany({
        where: {
          organizationId: ctx.orgId,
          ...(ctx.branchId ? { branchId: ctx.branchId } : {}),
        },
        orderBy: { eventDate: 'asc' },
      });
      return {
        events: events.map((ev) => ({
          id: ev.id,
          date: ev.eventDate.toISOString().slice(0, 10),
          title: ev.title,
          category: ev.category,
          description: ev.description ?? '',
        })),
      };
    });
  }

  async createCalendarEvent(
    ctx: TenantContext,
    input: { event_date: string; title: string; category: string; description?: string },
  ) {
    if (!ctx.branchId) {
      throw new ApiException(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', 'Branch context required.');
    }

    await this.subscriptionService.assertSeatAvailable(ctx.orgId, 1);
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const ev = await tx.calendarEvent.create({
        data: {
          organizationId: ctx.orgId,
          branchId: ctx.branchId!,
          eventDate: new Date(input.event_date),
          title: input.title.trim(),
          category: input.category.trim(),
          description: input.description?.trim() || null,
          createdBy: ctx.userId,
        },
      });
      await this.audit.logTx(tx, ctx, {
        entityType: 'calendar_event',
        entityId: ev.id,
        action: 'CALENDAR_EVENT_CREATED',
        afterState: { date: input.event_date, title: ev.title, category: ev.category },
      });
      return {
        id: ev.id,
        date: ev.eventDate.toISOString().slice(0, 10),
        title: ev.title,
        category: ev.category,
        description: ev.description ?? '',
      };
    });
  }

  async updateCalendarEvent(
    ctx: TenantContext,
    eventId: string,
    input: { event_date?: string; title?: string; category?: string; description?: string },
  ) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const existing = await tx.calendarEvent.findFirst({
        where: { id: eventId, organizationId: ctx.orgId },
      });
      if (!existing) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Calendar event not found.');
      }
      const ev = await tx.calendarEvent.update({
        where: { id: eventId },
        data: {
          ...(input.event_date ? { eventDate: new Date(input.event_date) } : {}),
          ...(input.title !== undefined ? { title: input.title.trim() } : {}),
          ...(input.category !== undefined ? { category: input.category.trim() } : {}),
          ...(input.description !== undefined ? { description: input.description.trim() || null } : {}),
        },
      });
      await this.audit.logTx(tx, ctx, {
        entityType: 'calendar_event',
        entityId: eventId,
        action: 'CALENDAR_EVENT_UPDATED',
        afterState: input,
      });
      return {
        id: ev.id,
        date: ev.eventDate.toISOString().slice(0, 10),
        title: ev.title,
        category: ev.category,
        description: ev.description ?? '',
      };
    });
  }

  async deleteCalendarEvent(ctx: TenantContext, eventId: string) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const existing = await tx.calendarEvent.findFirst({
        where: { id: eventId, organizationId: ctx.orgId },
      });
      if (!existing) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Calendar event not found.');
      }
      await tx.calendarEvent.delete({ where: { id: eventId } });
      await this.audit.logTx(tx, ctx, {
        entityType: 'calendar_event',
        entityId: eventId,
        action: 'CALENDAR_EVENT_DELETED',
      });
      return { status: 'DELETED', id: eventId };
    });
  }

  async getAcademySettings(ctx: TenantContext) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const org = await tx.organization.findUnique({
        where: { id: ctx.orgId },
        select: { id: true, name: true, currency: true, timezone: true },
      });
      const branch = ctx.branchId
        ? await tx.branch.findUnique({
            where: { id: ctx.branchId },
            select: { id: true, name: true, settings: true },
          })
        : await tx.branch.findFirst({
            where: { organizationId: ctx.orgId },
            select: { id: true, name: true, settings: true },
          });

      const saved = ((branch?.settings ?? {}) as Record<string, unknown>) || {};
      const logoUrl = this.storage
        ? await this.storage.refreshUrlIfManaged(saved.logo_url)
        : typeof saved.logo_url === 'string'
          ? saved.logo_url
          : '';
      const signatureUrl = this.storage
        ? await this.storage.refreshUrlIfManaged(saved.owner_signature_url)
        : typeof saved.owner_signature_url === 'string'
          ? saved.owner_signature_url
          : '';
      return {
        school_name: org?.name ?? 'Kindernest',
        branch_name: branch?.name ?? 'Main Campus',
        settings: {
          logo_url: logoUrl,
          tagline: typeof saved.tagline === 'string' ? saved.tagline : 'Learn • Play • Grow',
          owner_name: typeof saved.owner_name === 'string' ? saved.owner_name : '',
          owner_signature_url: signatureUrl,
          email: typeof saved.email === 'string' ? saved.email : '',
          phone: typeof saved.phone === 'string' ? saved.phone : '',
          website: typeof saved.website === 'string' ? saved.website : '',
          address: typeof saved.address === 'string' ? saved.address : '',
          academic_year: typeof saved.academic_year === 'string' ? saved.academic_year : '2026-27',
          schedules: Array.isArray(saved.schedules) ? saved.schedules : [],
          menus: Array.isArray(saved.menus) ? saved.menus : [],
          expenses: Array.isArray(saved.expenses) ? saved.expenses : [],
          paperwork: Array.isArray(saved.paperwork) ? saved.paperwork : [],
        },
      };
    });
  }

  async updateAcademySettings(ctx: TenantContext, input: Record<string, unknown>) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const schoolName = typeof input.school_name === 'string' ? input.school_name.trim() : undefined;

      if (schoolName) {
        await tx.organization.update({
          where: { id: ctx.orgId },
          data: { name: schoolName },
        });
      }

      const branch = ctx.branchId
        ? await tx.branch.findUnique({ where: { id: ctx.branchId } })
        : await tx.branch.findFirst({ where: { organizationId: ctx.orgId } });

      if (branch) {
        const current = ((branch.settings ?? {}) as Record<string, unknown>) || {};
        const allowedKeys = [
          'logo_url',
          'tagline',
          'owner_name',
          'owner_signature_url',
          'email',
          'phone',
          'website',
          'address',
          'academic_year',
        ];
        const nextSettings: Record<string, unknown> = { ...current };
        for (const key of allowedKeys) {
          if (typeof input[key] === 'string') {
            nextSettings[key] = (input[key] as string).trim();
          }
        }
        for (const listKey of ['schedules', 'menus', 'expenses', 'paperwork']) {
          if (Array.isArray(input[listKey])) {
            nextSettings[listKey] = input[listKey];
          }
        }
        const branchName = typeof input.branch_name === 'string' ? input.branch_name.trim() : undefined;
        await tx.branch.update({
          where: { id: branch.id },
          data: {
            ...(branchName ? { name: branchName } : {}),
            settings: nextSettings as Prisma.InputJsonValue,
          },
        });
      }

      return this.getAcademySettings(ctx);
    });
  }

  async getSchedules(ctx: TenantContext, filters?: { roomId?: string; day?: string }) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const branch = ctx.branchId
        ? await tx.branch.findUnique({ where: { id: ctx.branchId }, select: { id: true, settings: true } })
        : await tx.branch.findFirst({ where: { organizationId: ctx.orgId }, select: { id: true, settings: true } });
      const saved = ((branch?.settings ?? {}) as Record<string, unknown>) || {};
      let schedules = (Array.isArray(saved.schedules) ? saved.schedules : []) as ScheduleSlot[];
      if (filters?.day) {
        schedules = schedules.filter((s) => (s.day || 'Mon') === filters.day);
      }
      if (filters?.roomId) {
        schedules = schedules.filter((s) => s.room_id === filters.roomId);
      }
      return { schedules };
    });
  }

  async createSchedule(
    ctx: TenantContext,
    input: {
      day: ScheduleSlot['day'];
      time: string;
      end_time?: string;
      block: string;
      room_id?: string | null;
      room: string;
    },
  ) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const branch = ctx.branchId
        ? await tx.branch.findUnique({ where: { id: ctx.branchId } })
        : await tx.branch.findFirst({ where: { organizationId: ctx.orgId } });
      if (!branch) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Branch not found.');
      }

      let roomName = input.room.trim();
      let roomId: string | null = input.room_id ?? null;
      if (roomId) {
        const room = await tx.room.findFirst({
          where: { id: roomId, organizationId: ctx.orgId },
          select: { id: true, name: true, branchId: true },
        });
        if (!room) {
          throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Class not found.');
        }
        if (ctx.branchId && room.branchId !== ctx.branchId) {
          throw new ApiException(HttpStatus.FORBIDDEN, 'FORBIDDEN_BRANCH', 'Cannot access class from another branch.');
        }
        roomName = room.name;
        roomId = room.id;
      }

      const current = ((branch.settings ?? {}) as Record<string, unknown>) || {};
      const existing = (Array.isArray(current.schedules) ? current.schedules : []) as ScheduleSlot[];
      const schedule: ScheduleSlot = {
        id: `sched-${randomUUID()}`,
        day: input.day,
        time: input.time.trim(),
        ...(input.end_time?.trim() ? { end_time: input.end_time.trim() } : {}),
        block: input.block.trim(),
        room_id: roomId,
        room: roomName,
      };
      const nextSchedules = [...existing, schedule];

      await tx.branch.update({
        where: { id: branch.id },
        data: {
          settings: { ...current, schedules: nextSchedules } as unknown as Prisma.InputJsonValue,
        },
      });

      return { schedule, schedules: nextSchedules };
    });
  }

  async updateSchedule(
    ctx: TenantContext,
    id: string,
    input: Partial<{
      day: ScheduleSlot['day'];
      time: string;
      end_time?: string;
      block: string;
      room_id?: string | null;
      room: string;
    }>,
  ) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const branch = ctx.branchId
        ? await tx.branch.findUnique({ where: { id: ctx.branchId } })
        : await tx.branch.findFirst({ where: { organizationId: ctx.orgId } });
      if (!branch) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Branch not found.');
      }

      const current = ((branch.settings ?? {}) as Record<string, unknown>) || {};
      const existing = (Array.isArray(current.schedules) ? current.schedules : []) as ScheduleSlot[];
      const idx = existing.findIndex((s) => s.id === id);
      if (idx === -1) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Schedule slot not found.');
      }

      const prev = existing[idx];
      let roomName = typeof input.room === 'string' ? input.room.trim() : prev.room;
      let roomId = input.room_id !== undefined ? input.room_id : prev.room_id ?? null;

      if (input.room_id) {
        const room = await tx.room.findFirst({
          where: { id: input.room_id, organizationId: ctx.orgId },
          select: { id: true, name: true, branchId: true },
        });
        if (!room) {
          throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Class not found.');
        }
        if (ctx.branchId && room.branchId !== ctx.branchId) {
          throw new ApiException(HttpStatus.FORBIDDEN, 'FORBIDDEN_BRANCH', 'Cannot access class from another branch.');
        }
        roomName = room.name;
        roomId = room.id;
      }

      const updated: ScheduleSlot = {
        ...prev,
        ...(input.day ? { day: input.day } : {}),
        ...(typeof input.time === 'string' ? { time: input.time.trim() } : {}),
        ...(input.end_time !== undefined
          ? input.end_time.trim()
            ? { end_time: input.end_time.trim() }
            : { end_time: undefined }
          : {}),
        ...(typeof input.block === 'string' ? { block: input.block.trim() } : {}),
        room_id: roomId,
        room: roomName,
      };
      if (!updated.end_time) delete updated.end_time;

      const nextSchedules = existing.map((s) => (s.id === id ? updated : s));
      await tx.branch.update({
        where: { id: branch.id },
        data: {
          settings: { ...current, schedules: nextSchedules } as unknown as Prisma.InputJsonValue,
        },
      });

      return { schedule: updated, schedules: nextSchedules };
    });
  }

  async deleteSchedule(ctx: TenantContext, id: string) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const branch = ctx.branchId
        ? await tx.branch.findUnique({ where: { id: ctx.branchId } })
        : await tx.branch.findFirst({ where: { organizationId: ctx.orgId } });
      if (!branch) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Branch not found.');
      }

      const current = ((branch.settings ?? {}) as Record<string, unknown>) || {};
      const existing = (Array.isArray(current.schedules) ? current.schedules : []) as ScheduleSlot[];
      if (!existing.some((s) => s.id === id)) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Schedule slot not found.');
      }

      const nextSchedules = existing.filter((s) => s.id !== id);
      await tx.branch.update({
        where: { id: branch.id },
        data: {
          settings: { ...current, schedules: nextSchedules } as unknown as Prisma.InputJsonValue,
        },
      });

      return { ok: true, schedules: nextSchedules };
    });
  }

  async enterParentDashboard(ctx: TenantContext, studentId: string, guardianshipId: string) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const guardianship = await tx.guardianship.findFirst({
        where: {
          id: guardianshipId,
          studentId,
          organizationId: ctx.orgId,
        },
        include: {
          guardian: { select: { id: true, fullName: true } },
        },
      });
      if (!guardianship) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Parent link not found.');
      }
      if (ctx.branchId && guardianship.branchId !== ctx.branchId) {
        throw new ApiException(
          HttpStatus.FORBIDDEN,
          'FORBIDDEN_BRANCH',
          'Cannot access parent from another branch.',
        );
      }

      const accessToken = signJwt(
        {
          sub: guardianship.guardianId,
          org_id: guardianship.organizationId,
          branch_id: guardianship.branchId,
          role: 'PARENT',
          branch_ids: [guardianship.branchId],
        },
        3600,
      );

      await this.audit.logTx(tx, ctx, {
        entityType: 'guardianship',
        entityId: guardianship.id,
        action: 'ADMIN_ENTERED_PARENT_DASHBOARD',
        afterState: {
          guardian_id: guardianship.guardianId,
          student_id: studentId,
          relation: guardianship.relation,
        },
      });

      return {
        access_token: accessToken,
        org_id: guardianship.organizationId,
        branch_id: guardianship.branchId,
        user_id: guardianship.guardianId,
        full_name: guardianship.guardian.fullName,
        relation: guardianship.relation,
        role: 'PARENT' as const,
      };
    });
  }
}
