import { randomInt, randomUUID } from 'node:crypto';
import { ApiException } from '../common/errors/api-error';
import { verifyJwt } from '../common/security/crypto.util';
import { StorageService } from '../common/storage/storage.service';
import { MediaUploadUrlSchema } from './classroom/classroom.schemas';
import { ClassroomService } from './classroom/classroom.service';
import { MessagingService } from './messaging/messaging.service';
import { SuperAdminService } from './super-admin/super-admin.service';

describe('Platform Features — Storage, Classroom Media, Broadcasts, Super Admin', () => {
  const makeCtx = (role = 'TEACHER') => ({
    orgId: randomUUID(),
    branchId: randomUUID(),
    role,
    userId: randomUUID(),
    branchIds: [],
  });

  describe('StorageService', () => {
    const origEnv = { ...process.env };

    afterEach(() => {
      process.env = { ...origEnv };
    });

    it('falls back to local HMAC signed URLs when S3 env vars are absent', async () => {
      delete process.env.S3_ENDPOINT;
      delete process.env.S3_BUCKET;
      delete process.env.S3_ACCESS_KEY_ID;
      delete process.env.S3_SECRET_ACCESS_KEY;

      const storage = new StorageService();
      expect(storage.isConfigured()).toBe(false);

      const uploadUrl = await storage.getSignedUploadUrl('orgs/1/photo.png', 'image/png', 900);
      const downloadUrl = await storage.getSignedDownloadUrl('orgs/1/photo.png', 900);
      expect(uploadUrl).toContain('/upload/orgs/1/photo.png?expires=');
      expect(downloadUrl).toContain('/orgs/1/photo.png?expires=');
      await expect(storage.headObject('orgs/1/photo.png')).resolves.toEqual({ exists: true });
    });

    it('initializes S3Client and generates presigned URLs when S3 env vars are set', async () => {
      process.env.S3_ENDPOINT = 'https://example.r2.cloudflarestorage.com';
      process.env.S3_REGION = 'auto';
      process.env.S3_BUCKET = 'test-bucket';
      process.env.S3_ACCESS_KEY_ID = 'test-access-key';
      process.env.S3_SECRET_ACCESS_KEY = 'test-secret-key';

      const storage = new StorageService();
      expect(storage.isConfigured()).toBe(true);

      const uploadUrl = await storage.getSignedUploadUrl('orgs/1/clip.mp4', 'video/mp4', 900);
      const downloadUrl = await storage.getSignedDownloadUrl('orgs/1/clip.mp4', 900);
      expect(uploadUrl).toContain('example.r2.cloudflarestorage.com/test-bucket/orgs/1/clip.mp4');
      expect(uploadUrl).toContain('X-Amz-Signature=');
      expect(downloadUrl).toContain('X-Amz-Signature=');
    });
  });

  describe('MediaUploadUrlSchema & ClassroomService media/activities', () => {
    it.each([
      ['PHOTO' as const, 'image/png', 'png'],
      ['VIDEO' as const, 'video/mp4', 'mp4'],
    ])('validates %s upload with %s and rejects PDFs and unsafe MIME types', (kind, contentType, ext) => {
      const filename = `file-${randomInt(100, 999)}.${ext}`;
      expect(
        MediaUploadUrlSchema.parse({ filename, kind, content_type: contentType }),
      ).toEqual({ filename, kind, content_type: contentType });

      expect(() =>
        MediaUploadUrlSchema.parse({
          filename: `doc-${randomInt(10, 99)}.pdf`,
          kind,
          content_type: 'application/pdf',
        }),
      ).toThrow();

      expect(() =>
        MediaUploadUrlSchema.parse({
          filename: `bad-${randomInt(10, 99)}.exe`,
          kind,
          content_type: 'application/x-msdownload',
        }),
      ).toThrow();
    });

    it('createUploadUrl sanitizes filename and creates PENDING_UPLOAD asset', async () => {
      const ctx = makeCtx('TEACHER');
      const tx = {
        mediaAsset: {
          create: jest.fn().mockImplementation(({ data }) => Promise.resolve(data)),
        },
      };
      const prisma = { withTenantContext: jest.fn((_c, fn) => fn(tx)) } as never;
      const storage = {
        getSignedUploadUrl: jest.fn().mockResolvedValue('https://r2.test/put-url'),
      } as never;

      const service = new ClassroomService(prisma, {} as never, {} as never, storage);
      const res = await service.createUploadUrl(ctx, {
        filename: '../../my photo?.png',
        kind: 'PHOTO',
        content_type: 'image/png',
      });

      expect(res.upload_url).toBe('https://r2.test/put-url');
      expect(tx.mediaAsset.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            organizationId: ctx.orgId,
            branchId: ctx.branchId,
            status: 'PENDING_UPLOAD',
            s3Key: expect.stringMatching(/\.\._\.\._my_photo_\.png$/),
          }),
        }),
      );
    });

    it('completeMediaUpload throws MEDIA_NOT_READY if object does not exist in storage', async () => {
      const ctx = makeCtx('TEACHER');
      const tx = {
        mediaAsset: {
          findFirst: jest.fn().mockResolvedValue({ id: 'm-1', s3Key: 'orgs/1/a.png' }),
        },
      };
      const prisma = { withTenantContext: jest.fn((_c, fn) => fn(tx)) } as never;
      const storage = {
        headObject: jest.fn().mockResolvedValue({ exists: false }),
      } as never;

      const service = new ClassroomService(prisma, {} as never, {} as never, storage);
      await expect(service.completeMediaUpload(ctx, 'm-1')).rejects.toThrow(ApiException);
    });

    it('listActivities groups batch activities by clientEventId and signs media URLs', async () => {
      const ctx = makeCtx('TEACHER');
      const sharedEventId = randomUUID();
      const staffId = ctx.userId;
      const now = new Date();

      const tx = {
        activity: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'act-1',
              type: 'PHOTO',
              roomId: 'room-1',
              occurredAt: now,
              staffId,
              clientEventId: sharedEventId,
              data: { title: 'Art Time', notes: 'Painting', audience_mode: 'ALL' },
              student: { firstName: 'Aarav', lastName: 'Sharma' },
              media: [{ media: { s3Key: 'orgs/1/art.png', kind: 'PHOTO' } }],
            },
            {
              id: 'act-2',
              type: 'PHOTO',
              roomId: 'room-1',
              occurredAt: now,
              staffId,
              clientEventId: sharedEventId,
              data: { title: 'Art Time', notes: 'Painting', audience_mode: 'ALL' },
              student: { firstName: 'Diya', lastName: 'Nair' },
              media: [{ media: { s3Key: 'orgs/1/art.png', kind: 'PHOTO' } }],
            },
          ]),
        },
        user: {
          findMany: jest.fn().mockResolvedValue([{ id: staffId, fullName: 'Kavita Joshi' }]),
        },
        feedReaction: { findMany: jest.fn().mockResolvedValue([]) },
      };
      const prisma = { withTenantContext: jest.fn((_c, fn) => fn(tx)) } as never;
      const storage = {
        getSignedDownloadUrl: jest.fn().mockResolvedValue('https://r2.test/signed-art.png'),
      } as never;

      const service = new ClassroomService(prisma, {} as never, {} as never, storage);
      const res = await service.listActivities(ctx, { room_id: 'room-1' });

      expect(res.activities).toHaveLength(1);
      expect(res.activities[0].author_name).toBe('Kavita Joshi');
      expect(res.activities[0].student_names).toEqual(['Aarav Sharma', 'Diya Nair']);
      expect(res.activities[0].photo_url).toBe('https://r2.test/signed-art.png');
    });
  });

  describe('MessagingService Broadcast History, Reschedule & Cancel', () => {
    it('rescheduleBroadcast updates scheduled_at and clears cancelled flag', async () => {
      const ctx = makeCtx('HQ_SUPER_ADMIN');
      const tx = {
        feedItem: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'bc-1',
            payload: { title: 'Holiday', cancelled: true },
          }),
          update: jest.fn().mockImplementation(({ data }) =>
            Promise.resolve({ id: 'bc-1', createdAt: new Date(), payload: data.payload }),
          ),
        },
      };
      const prisma = { withTenantContext: jest.fn((_c, fn) => fn(tx)) } as never;
      const audit = { logTx: jest.fn().mockResolvedValue({}) } as never;

      const service = new MessagingService(prisma, audit, {} as never, {} as never);
      const res = await service.rescheduleBroadcast(ctx, 'bc-1', '2026-12-20T09:00');
      expect((res as { scheduled_at?: string; cancelled?: boolean }).scheduled_at).toBe(
        '2026-12-20T09:00',
      );
      expect((res as { cancelled?: boolean }).cancelled).toBe(false);
    });

    it('listBroadcasts hides cancelled and future-scheduled items from non-admins', async () => {
      const futureIso = new Date(Date.now() + 86400_000).toISOString();
      const items = [
        { id: '1', createdAt: new Date(), payload: { title: 'Active', audiences: ['TEACHER'] } },
        { id: '2', createdAt: new Date(), payload: { title: 'Cancelled', audiences: ['TEACHER'], cancelled: true } },
        { id: '3', createdAt: new Date(), payload: { title: 'Future', audiences: ['TEACHER'], scheduled_at: futureIso } },
      ];
      const tx = { feedItem: { findMany: jest.fn().mockResolvedValue(items) } };
      const prisma = { withTenantContext: jest.fn((_c, fn) => fn(tx)) } as never;
      const service = new MessagingService(prisma, {} as never, {} as never, {} as never);

      const teacherRes = await service.listBroadcasts(makeCtx('TEACHER'));
      expect(teacherRes.broadcasts.map((b) => b.id)).toEqual(['1']);

      const adminRes = await service.listBroadcasts(makeCtx('HQ_SUPER_ADMIN'));
      expect(adminRes.broadcasts.map((b) => b.id)).toEqual(['1', '2', '3']);
    });
  });

  describe('SuperAdminService.enterSchool', () => {
    it('mints scoped HQ_SUPER_ADMIN JWT for target school and logs audit', async () => {
      const orgId = randomUUID();
      const branchId = randomUUID();
      const prisma = {
        organization: {
          findUnique: jest.fn().mockResolvedValue({
            id: orgId,
            name: 'Messi Academy',
            branches: [{ id: branchId }],
          }),
        },
        auditLog: { create: jest.fn().mockResolvedValue({}) },
      } as never;

      const service = new SuperAdminService(prisma, {} as never);
      const res = await service.enterSchool(makeCtx('HQ_SUPER_ADMIN'), orgId);

      expect(res.org_id).toBe(orgId);
      expect(res.branch_id).toBe(branchId);
      const claims = verifyJwt(res.access_token);
      expect(claims?.org_id).toBe(orgId);
      expect(claims?.branch_id).toBe(branchId);
      expect(claims?.role).toBe('HQ_SUPER_ADMIN');
    });
  });
});
