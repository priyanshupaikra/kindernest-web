import { randomInt, randomUUID } from 'node:crypto';
import { ApiException } from '../common/errors/api-error';
import { generateClassCode, generateStudentCode } from '../common/security/crypto.util';
import { AdminService } from './admin/admin.service';
import { AuthService } from './auth/auth.service';
import { FamilyService } from './family/family.service';
import { SuperAdminService } from './super-admin/super-admin.service';

describe('Dynamic Multi-Module Flows', () => {
  const makeCtx = (role: string) => ({
    orgId: randomUUID(),
    branchId: randomUUID(),
    role,
    userId: randomUUID(),
    branchIds: [],
  });

  test.each([
    ['IN', 'Asia/Kolkata', 'INR'],
    ['US', 'America/New_York', 'USD'],
    ['UK', 'Europe/London', 'GBP'],
  ])('SuperAdminService.onboardSchool creates dynamic school for region %s', async (region, tz, currency) => {
    const orgId = randomUUID();
    const branchId = randomUUID();
    const schoolName = `Academy-${randomInt(1000, 9999)}`;
    const branchName = `Campus-${randomInt(100, 999)}`;
    const adminEmail = `director-${randomInt(1000, 9999)}@xorbay.com`;

    const tx = {
      organization: { create: jest.fn().mockResolvedValue({ id: orgId, name: schoolName, regionPack: region, timezone: tz, currency }) },
      branch: { create: jest.fn().mockResolvedValue({ id: branchId, name: branchName }) },
      $executeRaw: jest.fn().mockResolvedValue(1),
      room: { create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: randomUUID(), ...data })) },
      user: { create: jest.fn().mockResolvedValue({ id: randomUUID(), fullName: 'Director', email: adminEmail }) },
      membership: { create: jest.fn().mockResolvedValue({}) },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    };

    const prisma = {
      user: { findUnique: jest.fn().mockResolvedValue(null) },
      $transaction: jest.fn((fn) => fn(tx)),
    } as never;

    const service = new SuperAdminService(prisma, {} as never);
    const res = await service.onboardSchool(makeCtx('HQ_SUPER_ADMIN'), {
      school_name: schoolName,
      region_pack: region,
      timezone: tz,
      currency,
      branch_name: branchName,
      quiet_hours_start: '21:00',
      quiet_hours_end: '07:00',
      rooms: [
        { name: `Room-${randomInt(1, 99)}`, age_band: '2-3y', capacity: 10, max_ratio: 5 },
      ],
      admin_name: 'Director',
      admin_email: adminEmail,
      admin_password: `Pass#${randomInt(1000, 9999)}`,
    });

    expect(res.organization.name).toBe(schoolName);
    expect(res.rooms).toHaveLength(1);
    expect(res.rooms[0].class_code).toMatch(/^XORB\d{4}$/);
  });

  test.each([
    [500000, [{ title: 'Phonics', category: 'SUBJECT' as const, amount_minor: 200000, frequency: 'MONTHLY' as const }]],
    [1000000, [
      { title: 'Art', category: 'ACTIVITY' as const, amount_minor: 150000, frequency: 'MONTHLY' as const },
      { title: 'Music', category: 'ACTIVITY' as const, amount_minor: 120000, frequency: 'MONTHLY' as const },
    ]],
  ])('AdminService.createRoom computes dynamic total_fee_minor from base (%i) + items', async (baseFee, items) => {
    const ctx = makeCtx('BRANCH_ADMIN');
    const expectedSum = baseFee + items.reduce((s, i) => s + i.amount_minor, 0);

    const tx = {
      room: {
        create: jest.fn().mockImplementation(({ data }) =>
          Promise.resolve({ id: randomUUID(), ...data }),
        ),
      },
    };
    const prisma = { withTenantContext: jest.fn((_c, fn) => fn(tx)) } as never;
    const audit = { logTx: jest.fn().mockResolvedValue({}) } as never;

    const service = new AdminService(prisma, audit, { assertSeatAvailable: jest.fn() } as never);
    const created = await service.createRoom(ctx, {
      name: `Class-${randomInt(100, 999)}`,
      age_band: '3-4y',
      base_fee_minor: baseFee,
      fee_items: items,
    });

    expect(created.class_code).toMatch(/^XORB\d{4}$/);
    expect(created.total_fee_minor).toBe(expectedSum);
    expect(created.fee_items).toHaveLength(items.length);
  });

  test.each(['FATHER', 'MOTHER', 'GUARDIAN'] as const)(
    'FamilyService.requestStudentLink creates PENDING_ADMIN_APPROVAL for relation %s',
    async (relation) => {
      const ctx = makeCtx('PARENT');
      const studentCode = generateStudentCode();
      const studentId = randomUUID();

      const tx = {
        student: {
          findFirst: jest.fn().mockResolvedValue({
            id: studentId,
            branchId: ctx.branchId,
            firstName: 'Child',
            lastName: String(randomInt(10, 99)),
            studentCode,
          }),
        },
        guardianship: {
          findUnique: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockResolvedValue({ id: randomUUID(), relation, approvedByAdmin: false }),
        },
      };
      const prisma = { withTenantContext: jest.fn((_c, fn) => fn(tx)) } as never;
      const audit = { logTx: jest.fn().mockResolvedValue({}) } as never;

      const service = new FamilyService(prisma, audit, {} as never, {} as never, {} as never, {} as never);
      const res = await service.requestStudentLink(ctx, { student_code: studentCode, relation });

      expect(res.status).toBe('PENDING_ADMIN_APPROVAL');
      expect(res.relation).toBe(relation);
      expect(res.student_code).toBe(studentCode);
    },
  );

  it('AuthService.login authenticates dynamic SUPER_ADMIN credentials from env', async () => {
    const dynamicEmail = `super-${randomInt(100, 999)}@xorbay.com`;
    const dynamicPass = `Secret-${randomUUID().slice(0, 8)}`;
    process.env.SUPER_ADMIN_EMAIL = dynamicEmail;
    process.env.SUPER_ADMIN_PASSWORD = dynamicPass;

    const prisma = {
      organization: { findFirst: jest.fn().mockResolvedValue({ id: randomUUID() }) },
      branch: { findFirst: jest.fn().mockResolvedValue({ id: randomUUID() }) },
      user: { upsert: jest.fn().mockResolvedValue({ id: randomUUID(), email: dynamicEmail }) },
    } as never;
    const redis = { set: jest.fn().mockResolvedValue(undefined) } as never;

    const service = new AuthService(prisma, redis, {} as never);
    const tokens = await service.login({ email: dynamicEmail, password: dynamicPass });
    expect(tokens.access_token).toBeTruthy();

    await expect(
      service.login({ email: dynamicEmail, password: 'wrong-password' }),
    ).rejects.toThrow(ApiException);
  });

  it('generateClassCode and generateStudentCode produce valid unique-format codes', () => {
    const classCodes = new Set(Array.from({ length: 20 }, () => generateClassCode()));
    const studentCodes = new Set(Array.from({ length: 20 }, () => generateStudentCode()));
    for (const c of classCodes) expect(c).toMatch(/^XORB\d{4}$/);
    for (const s of studentCodes) expect(s).toMatch(/^STU\d{5}$/);
  });
});
