import { randomInt } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import { CouponTier, DiscountType, Role, SubscriptionCycle, SubscriptionStatus } from '@prisma/client';
import { ApiException } from '../../common/errors/api-error';
import { TenantContext } from '../../common/middleware/tenant-context.middleware';
import { generateClassCode, hashSecret, signJwt } from '../../common/security/crypto.util';
import { StorageService } from '../../common/storage/storage.service';
import { PrismaService } from '../../prisma/prisma.service';
import { SubscriptionService } from '../subscription/subscription.service';

@Injectable()
export class SuperAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly subscriptionService: SubscriptionService,
    private readonly storage?: StorageService,
  ) {}

  async getOverview() {
    const [organizations, branches, users, students, rooms, invoices] = await Promise.all([
      this.prisma.organization.count(),
      this.prisma.branch.count(),
      this.prisma.user.count(),
      this.prisma.student.count(),
      this.prisma.room.count(),
      this.prisma.invoice.count(),
    ]);

    return {
      kpis: {
        organizations,
        branches,
        users,
        students,
        rooms,
        invoices,
      },
    };
  }

  async listSchools() {
    const orgs = await this.prisma.organization.findMany({
      include: {
        branches: {
          include: {
            rooms: true,
            _count: {
              select: { students: true, memberships: true },
            },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    return {
      schools: await Promise.all(
        orgs.map(async (org) => {
          const firstSettings = ((org.branches[0]?.settings ?? {}) as Record<string, unknown>) || {};
          const logoUrl = this.storage
            ? await this.storage.refreshUrlIfManaged(firstSettings.logo_url)
            : typeof firstSettings.logo_url === 'string'
              ? firstSettings.logo_url
              : '';
          return {
            id: org.id,
            name: org.name,
            region_pack: org.regionPack,
            timezone: org.timezone,
            currency: org.currency,
            logo_url: logoUrl,
            created_at: org.createdAt,
            branches: org.branches.map((b) => ({
              id: b.id,
              name: b.name,
              room_count: b.rooms.length,
              student_count: b._count.students,
              staff_and_member_count: b._count.memberships,
              rooms: b.rooms.map((r) => ({
                id: r.id,
                name: r.name,
                class_code: r.classCode,
                age_band: r.ageBand,
                capacity: r.capacity,
                max_ratio: r.maxRatio,
              })),
            })),
          };
        }),
      ),
    };
  }

  async updateSchoolLogo(orgId: string, logoUrl: string) {
    const branches = await this.prisma.branch.findMany({
      where: { organizationId: orgId },
    });
    if (branches.length === 0) {
      throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'School not found.');
    }
    const trimmed = logoUrl.trim();
    await this.prisma.$transaction(
      branches.map((b) => {
        const current = ((b.settings ?? {}) as Record<string, unknown>) || {};
        return this.prisma.branch.update({
          where: { id: b.id },
          data: {
            settings: {
              ...current,
              logo_url: trimmed,
            },
          },
        });
      }),
    );
    return { organization_id: orgId, logo_url: trimmed };
  }

  async onboardSchool(
    ctx: TenantContext,
    input: {
      school_name: string;
      region_pack: string;
      timezone: string;
      currency: string;
      branch_name: string;
      quiet_hours_start: string;
      quiet_hours_end: string;
      rooms: Array<{ name: string; age_band: string; capacity: number; max_ratio: number }>;
      logo_url?: string;
      admin_name: string;
      admin_email: string;
      admin_password: string;
      plan_id?: string;
      cycle?: SubscriptionCycle;
      coupon_code?: string;
    },
  ) {
    const existingAdmin = await this.prisma.user.findUnique({
      where: { email: input.admin_email },
    });
    if (existingAdmin) {
      throw new ApiException(
        HttpStatus.CONFLICT,
        'VALIDATION_ERROR',
        'A user with this admin email already exists.',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      const org = await tx.organization.create({
        data: {
          name: input.school_name,
          regionPack: input.region_pack,
          timezone: input.timezone,
          currency: input.currency,
        },
      });

      const branch = await tx.branch.create({
        data: {
          organizationId: org.id,
          name: input.branch_name,
          settings: {
            quick_scan: true,
            ...(input.logo_url ? { logo_url: input.logo_url.trim() } : {}),
            quiet_hours: {
              start: input.quiet_hours_start,
              end: input.quiet_hours_end,
            },
          },
        },
      });

      await tx.$executeRaw`SELECT set_config('app.org_id', ${org.id}, true)`;
      await tx.$executeRaw`SELECT set_config('app.branch_id', ${branch.id}, true)`;
      await tx.$executeRaw`SELECT set_config('app.role', 'HQ_SUPER_ADMIN', true)`;
      await tx.$executeRaw`SELECT set_config('app.user_id', ${ctx.userId}, true)`;

      const createdRooms = [];
      for (const r of input.rooms) {
        createdRooms.push(
          await tx.room.create({
            data: {
              organizationId: org.id,
              branchId: branch.id,
              name: r.name,
              classCode: generateClassCode(),
              ageBand: r.age_band,
              capacity: r.capacity,
              maxRatio: r.max_ratio,
            },
          }),
        );
      }

      const adminUser = await tx.user.create({
        data: {
          fullName: input.admin_name,
          email: input.admin_email,
          passwordHash: hashSecret(input.admin_password),
        },
      });

      await tx.membership.create({
        data: {
          userId: adminUser.id,
          organizationId: org.id,
          branchId: branch.id,
          role: Role.BRANCH_ADMIN,
        },
      });

      if (input.plan_id) {
        await this.subscriptionService.activatePlanTx(tx, {
          organizationId: org.id,
          planId: input.plan_id,
          cycle: input.cycle ?? 'MONTHLY',
          couponCode: input.coupon_code,
        });
      }

      return {
        organization: org,
        branch,
        rooms: createdRooms.map((r) => ({
          id: r.id,
          name: r.name,
          class_code: r.classCode,
          age_band: r.ageBand,
          capacity: r.capacity,
          max_ratio: r.maxRatio,
          base_fee_minor: Number(r.baseFeeMinor),
        })),
        admin: {
          id: adminUser.id,
          full_name: adminUser.fullName,
          email: adminUser.email,
        },
      };
    });
  }

  async addBranch(
    ctx: TenantContext,
    orgId: string,
    input: { name: string; quick_scan: boolean },
  ) {
    const org = await this.prisma.organization.findUnique({ where: { id: orgId } });
    if (!org) {
      throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'School not found.');
    }

    return this.prisma.$transaction(async (tx) => {
      const branch = await tx.branch.create({
        data: {
          organizationId: org.id,
          name: input.name,
          settings: {
            quick_scan: input.quick_scan,
            quiet_hours: { start: '21:00', end: '07:00' },
          },
        },
      });

      await tx.$executeRaw`SELECT set_config('app.org_id', ${org.id}, true)`;
      await tx.$executeRaw`SELECT set_config('app.branch_id', ${branch.id}, true)`;
      await tx.$executeRaw`SELECT set_config('app.role', 'HQ_SUPER_ADMIN', true)`;
      await tx.$executeRaw`SELECT set_config('app.user_id', ${ctx.userId}, true)`;

      return branch;
    });
  }

  async listUsers() {
    const users = await this.prisma.user.findMany({
      include: {
        memberships: {
          include: {
            organization: { select: { name: true } },
            branch: { select: { name: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });

    return {
      users: users.map((u) => ({
        id: u.id,
        full_name: u.fullName,
        email: u.email,
        created_at: u.createdAt,
        memberships: u.memberships.map((m) => ({
          role: m.role,
          organization: m.organization.name,
          branch: m.branch?.name ?? 'All Branches',
        })),
      })),
    };
  }

  async createUser(
    ctx: TenantContext,
    input: {
      full_name: string;
      email: string;
      password: string;
      organization_id: string;
      branch_id?: string;
      role: Role;
      pin?: string;
    },
  ) {
    const existing = await this.prisma.user.findUnique({ where: { email: input.email } });
    if (existing) {
      throw new ApiException(HttpStatus.CONFLICT, 'VALIDATION_ERROR', 'Email already in use.');
    }
    if (['BRANCH_ADMIN', 'TEACHER', 'STAFF', 'ACCOUNTANT'].includes(input.role)) {
      await this.subscriptionService.assertSeatAvailable(input.organization_id, 1);
    }

    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.org_id', ${input.organization_id}, true)`;
      await tx.$executeRaw`SELECT set_config('app.branch_id', ${input.branch_id ?? ''}, true)`;
      await tx.$executeRaw`SELECT set_config('app.role', 'HQ_SUPER_ADMIN', true)`;
      await tx.$executeRaw`SELECT set_config('app.user_id', ${ctx.userId}, true)`;

      const user = await tx.user.create({
        data: {
          fullName: input.full_name,
          email: input.email,
          passwordHash: hashSecret(input.password),
          pinHash: input.pin ? hashSecret(input.pin) : null,
        },
      });

      await tx.membership.create({
        data: {
          userId: user.id,
          organizationId: input.organization_id,
          branchId: input.branch_id ?? null,
          role: input.role,
        },
      });

      return {
        id: user.id,
        full_name: user.fullName,
        email: user.email,
        role: input.role,
      };
    });
  }

  async getSchoolData(ctx: TenantContext, orgId?: string) {
    const orgs = await this.prisma.organization.findMany({
      where: orgId ? { id: orgId } : undefined,
      select: { id: true, name: true },
    });

    const students: Array<Record<string, unknown>> = [];
    const parents: Array<Record<string, unknown>> = [];
    const rooms: Array<Record<string, unknown>> = [];
    const programs: Array<Record<string, unknown>> = [];
    const invoices: Array<Record<string, unknown>> = [];
    const staff: Array<Record<string, unknown>> = [];
    const inquiries: Array<Record<string, unknown>> = [];

    for (const org of orgs) {
      await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.org_id', ${org.id}, true)`;
        await tx.$executeRaw`SELECT set_config('app.branch_id', '', true)`;
        await tx.$executeRaw`SELECT set_config('app.role', 'HQ_SUPER_ADMIN', true)`;
        await tx.$executeRaw`SELECT set_config('app.user_id', ${ctx.userId}, true)`;

        const [orgStudents, orgGuardians, orgRooms, orgPrograms, orgInvoices, orgStaff, orgInquiries] =
          await Promise.all([
            tx.student.findMany({
              where: { organizationId: org.id },
              include: {
                roomAssignments: { where: { assignedTo: null }, include: { room: true } },
                guardianships: true,
              },
            }),
            tx.guardianship.findMany({
              where: { organizationId: org.id },
              include: {
                guardian: { select: { id: true, fullName: true, email: true, phone: true } },
                student: { select: { firstName: true, lastName: true, studentCode: true } },
              },
            }),
            tx.room.findMany({ where: { organizationId: org.id } }),
            tx.program.findMany({ where: { organizationId: org.id } }),
            tx.invoice.findMany({
              where: { organizationId: org.id },
              include: { student: { select: { firstName: true, lastName: true } } },
            }),
            tx.staffProfile.findMany({
              where: { organizationId: org.id },
              include: {
                user: { select: { fullName: true, email: true } },
                credentials: true,
              },
            }),
            tx.inquiry.findMany({ where: { organizationId: org.id } }),
          ]);

        for (const s of orgStudents) {
          students.push({
            id: s.id,
            school: org.name,
            student_code: s.studentCode,
            name: `${s.firstName} ${s.lastName}`,
            status: s.status,
            room: s.roomAssignments[0]?.room?.name ?? 'Unassigned',
            parent_count: s.guardianships.length,
          });
        }
        for (const g of orgGuardians) {
          parents.push({
            id: g.id,
            school: org.name,
            name: g.guardian.fullName,
            email: g.guardian.email,
            phone: g.guardian.phone,
            relation: g.relation,
            student: `${g.student.firstName} ${g.student.lastName}`,
            student_code: g.student.studentCode,
            approved: g.approvedByAdmin,
          });
        }
        for (const r of orgRooms) {
          rooms.push({
            id: r.id,
            school: org.name,
            name: r.name,
            class_code: r.classCode,
            age_band: r.ageBand,
            capacity: r.capacity,
            max_ratio: r.maxRatio,
            base_fee_minor: Number(r.baseFeeMinor),
          });
        }
        for (const p of orgPrograms) {
          programs.push({
            id: p.id,
            school: org.name,
            name: p.name,
            age_range: p.ageRange,
            capacity: p.capacity,
          });
        }
        for (const inv of orgInvoices) {
          invoices.push({
            id: inv.id,
            school: org.name,
            student: `${inv.student.firstName} ${inv.student.lastName}`,
            status: inv.status,
            total_minor: Number(inv.totalMinor),
            currency: inv.currency,
            due_date: inv.dueDate.toISOString().slice(0, 10),
          });
        }
        for (const st of orgStaff) {
          staff.push({
            id: st.id,
            school: org.name,
            name: st.user.fullName,
            email: st.user.email,
            is_qualified: st.isQualified,
            credentials_count: st.credentials.length,
          });
        }
        for (const inq of orgInquiries) {
          inquiries.push({
            id: inq.id,
            school: org.name,
            parent_name: inq.parentName,
            student_name: inq.studentName,
            stage: inq.stage,
            sibling_enrolled: inq.siblingEnrolled,
          });
        }
      });
    }

    return {
      students,
      parents,
      rooms,
      programs,
      invoices,
      staff,
      inquiries,
    };
  }

  async enterSchool(ctx: TenantContext, orgId: string, branchId?: string) {
    const org = await this.prisma.organization.findUnique({
      where: { id: orgId },
      include: { branches: { orderBy: { createdAt: 'asc' } } },
    });
    if (!org) {
      throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Organization not found.');
    }

    const targetBranch = branchId
      ? org.branches.find((b) => b.id === branchId)
      : org.branches[0];
    if (!targetBranch) {
      throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'No branch found for this school.');
    }

    const accessToken = signJwt(
      {
        sub: ctx.userId,
        org_id: org.id,
        branch_id: targetBranch.id,
        role: 'HQ_SUPER_ADMIN',
        branch_ids: org.branches.map((b) => b.id),
      },
      3600,
    );

    return {
      access_token: accessToken,
      org_id: org.id,
      branch_id: targetBranch.id,
      org_name: org.name,
      role: 'HQ_SUPER_ADMIN',
    };
  }

  async regenerateAdminPassword(ctx: TenantContext, orgId: string) {
    const org = await this.prisma.organization.findUnique({
      where: { id: orgId },
      select: { id: true, name: true },
    });
    if (!org) {
      throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Organization not found.');
    }

    const adminMembership = await this.prisma.membership.findFirst({
      where: { organizationId: orgId, role: 'BRANCH_ADMIN' },
    });
    if (!adminMembership) {
      throw new ApiException(
        HttpStatus.NOT_FOUND,
        'NOT_FOUND',
        'No Branch Admin found for this school.',
      );
    }

    const adminUser = await this.prisma.user.findUnique({
      where: { id: adminMembership.userId },
      select: { id: true, fullName: true, email: true },
    });
    if (!adminUser) {
      throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Admin user not found.');
    }

    const upper = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    const lower = 'abcdefghijklmnopqrstuvwxyz';
    const symbols = '@#$%&*';
    const digits = '0123456789';
    const all = upper + lower + digits + symbols;
    const chars = [
      upper[randomInt(upper.length)],
      lower[randomInt(lower.length)],
      digits[randomInt(digits.length)],
      symbols[randomInt(symbols.length)],
      ...Array.from({ length: 8 }, () => all[randomInt(all.length)]),
    ];
    for (let i = chars.length - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [chars[i], chars[j]] = [chars[j], chars[i]];
    }
    const temporaryPassword = chars.join('');

    await this.prisma.user.update({
      where: { id: adminUser.id },
      data: { passwordHash: hashSecret(temporaryPassword) },
    });

    return {
      school_name: org.name,
      full_name: adminUser.fullName,
      email: adminUser.email ?? '',
      temporary_password: temporaryPassword,
    };
  }

  async listSubscriptions() {
    const orgs = await this.prisma.organization.findMany({
      orderBy: { createdAt: 'desc' },
      select: { id: true, name: true, createdAt: true },
    });

    const items = await Promise.all(
      orgs.map(async (org) => {
        const subStatus = await this.subscriptionService.getOrgSubscriptionStatus(org.id);
        return {
          organization_id: org.id,
          school_name: org.name,
          ...subStatus,
        };
      }),
    );

    return {
      subscriptions: items,
      catalog: this.subscriptionService.getPricingCatalog(),
    };
  }

  async assignSubscription(input: {
    organization_id: string;
    plan_id?: string;
    plan_name?: string;
    seat_limit: number;
    cycle: SubscriptionCycle;
    base_price_inr?: number;
    coupon_code?: string;
  }) {
    const org = await this.prisma.organization.findUnique({
      where: { id: input.organization_id },
      select: { id: true, name: true },
    });
    if (!org) {
      throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'School organization not found.');
    }

    return this.prisma.$transaction(async (tx) => {
      const saved = await this.subscriptionService.activatePlanTx(tx, {
        organizationId: org.id,
        planId: input.plan_id,
        planName: input.plan_name,
        seatLimit: input.seat_limit,
        cycle: input.cycle,
        basePriceInr: input.base_price_inr,
        couponCode: input.coupon_code,
      });

      return {
        id: saved.id,
        organization_id: org.id,
        school_name: org.name,
        plan_id: saved.planId,
        plan_name: saved.planName,
        seat_limit: saved.seatLimit,
        cycle: saved.cycle,
        status: saved.status,
        base_price_inr: saved.basePriceInr,
        discount_inr: saved.discountInr,
        final_price_inr: saved.finalPriceInr,
        coupon_code: saved.couponCode,
        starts_at: saved.startsAt.toISOString(),
        expires_at: saved.expiresAt.toISOString(),
      };
    });
  }

  async updateSubscriptionStatus(orgId: string, status: SubscriptionStatus) {
    const existing = await this.prisma.schoolSubscription.findUnique({
      where: { organizationId: orgId },
    });
    if (!existing) {
      throw new ApiException(
        HttpStatus.NOT_FOUND,
        'NOT_FOUND',
        'No subscription assigned to this school yet. Assign a plan first.',
      );
    }

    const data: { status: SubscriptionStatus; expiresAt?: Date } = { status };
    if (status === 'ACTIVE' && existing.expiresAt.getTime() <= Date.now()) {
      data.expiresAt = this.subscriptionService.computeExpiryDate(new Date(), existing.cycle);
    }

    const updated = await this.prisma.schoolSubscription.update({
      where: { organizationId: orgId },
      data,
    });

    return {
      organization_id: updated.organizationId,
      status: updated.status,
      expires_at: updated.expiresAt.toISOString(),
    };
  }

  async listCoupons() {
    const coupons = await this.prisma.subscriptionCoupon.findMany({
      orderBy: { createdAt: 'desc' },
    });
    return {
      coupons: coupons.map((c) => ({
        id: c.id,
        code: c.code,
        tier: c.tier,
        discount_type: c.discountType,
        discount_value: c.discountValue,
        is_active: c.isActive,
        valid_until: c.validUntil ? c.validUntil.toISOString() : null,
        max_uses: c.maxUses,
        used_count: c.usedCount,
        created_at: c.createdAt.toISOString(),
      })),
    };
  }

  async createCoupon(input: {
    code: string;
    tier: CouponTier;
    discount_type: DiscountType;
    discount_value: number;
    valid_until?: string;
    max_uses?: number;
  }) {
    const code = input.code.trim().toUpperCase();
    const existing = await this.prisma.subscriptionCoupon.findUnique({ where: { code } });
    if (existing) {
      throw new ApiException(HttpStatus.CONFLICT, 'VALIDATION_ERROR', `Coupon "${code}" already exists.`);
    }
    if (input.discount_type === 'PERCENT' && input.discount_value > 100) {
      throw new ApiException(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', 'Percentage discount cannot exceed 100%.');
    }

    const created = await this.prisma.subscriptionCoupon.create({
      data: {
        code,
        tier: input.tier,
        discountType: input.discount_type,
        discountValue: input.discount_value,
        validUntil: input.valid_until ? new Date(input.valid_until) : null,
        maxUses: input.max_uses ?? null,
      },
    });

    return {
      id: created.id,
      code: created.code,
      tier: created.tier,
      discount_type: created.discountType,
      discount_value: created.discountValue,
      is_active: created.isActive,
      valid_until: created.validUntil ? created.validUntil.toISOString() : null,
      max_uses: created.maxUses,
      used_count: created.usedCount,
    };
  }

  async updateCoupon(
    id: string,
    input: {
      code?: string;
      tier?: CouponTier;
      discount_type?: DiscountType;
      is_active?: boolean;
      discount_value?: number;
      valid_until?: string | null;
      max_uses?: number | null;
    },
  ) {
    const existing = await this.prisma.subscriptionCoupon.findUnique({ where: { id } });
    if (!existing) {
      throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Coupon not found.');
    }

    const nextCode = input.code ? input.code.trim().toUpperCase() : undefined;
    if (nextCode && nextCode !== existing.code) {
      const conflict = await this.prisma.subscriptionCoupon.findUnique({ where: { code: nextCode } });
      if (conflict) {
        throw new ApiException(HttpStatus.CONFLICT, 'VALIDATION_ERROR', `Coupon "${nextCode}" already exists.`);
      }
    }

    const effectiveType = input.discount_type ?? existing.discountType;
    const effectiveVal = input.discount_value ?? existing.discountValue;
    if (effectiveType === 'PERCENT' && effectiveVal > 100) {
      throw new ApiException(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', 'Percentage discount cannot exceed 100%.');
    }

    const updated = await this.prisma.subscriptionCoupon.update({
      where: { id },
      data: {
        ...(nextCode !== undefined ? { code: nextCode } : {}),
        ...(input.tier !== undefined ? { tier: input.tier } : {}),
        ...(input.discount_type !== undefined ? { discountType: input.discount_type } : {}),
        ...(input.is_active !== undefined ? { isActive: input.is_active } : {}),
        ...(input.discount_value !== undefined ? { discountValue: input.discount_value } : {}),
        ...(input.valid_until !== undefined
          ? { validUntil: input.valid_until ? new Date(input.valid_until) : null }
          : {}),
        ...(input.max_uses !== undefined ? { maxUses: input.max_uses } : {}),
      },
    });

    return { id: updated.id, code: updated.code, is_active: updated.isActive };
  }

  async deleteCoupon(id: string) {
    const existing = await this.prisma.subscriptionCoupon.findUnique({ where: { id } });
    if (!existing) {
      throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Coupon not found.');
    }
    await this.prisma.subscriptionCoupon.delete({ where: { id } });
    return { deleted: true, id };
  }

  listPlans() {
    return this.subscriptionService.listPlans(true);
  }

  createPlan(input: Parameters<SubscriptionService['createPlan']>[0]) {
    return this.subscriptionService.createPlan(input);
  }

  updatePlan(id: string, input: Parameters<SubscriptionService['updatePlan']>[1]) {
    return this.subscriptionService.updatePlan(id, input);
  }

  deletePlan(id: string) {
    return this.subscriptionService.deletePlan(id);
  }
}
