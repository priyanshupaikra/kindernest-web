import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { Tenant } from '../../common/decorators/tenant.decorator';
import { Roles } from '../../common/guards/rbac.guard';
import { TenantContext } from '../../common/middleware/tenant-context.middleware';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { StorageService } from '../../common/storage/storage.service';
import { E2eeService } from './e2ee.service';

const UploadPreKeysSchema = z.object({
  identity_key: z.string().min(16),
  signed_pre_key: z.string().min(16),
  signed_pre_key_sig: z.string().min(16),
  one_time_pre_keys: z
    .array(
      z.object({
        key_id: z.number().int().nonnegative(),
        public_key: z.string().min(16),
      }),
    )
    .max(200)
    .default([]),
});

const PresignUploadSchema = z.object({
  content_type: z.string().min(3).default('application/octet-stream'),
  thread_id: z.string().uuid().optional(),
  file_ext: z.string().max(12).default('bin'),
});

@Controller()
@Roles('HQ_SUPER_ADMIN', 'BRANCH_ADMIN', 'TEACHER', 'STAFF', 'PARENT', 'STUDENT')
export class E2eeController {
  constructor(
    private readonly e2ee: E2eeService,
    private readonly storage: StorageService,
  ) {}

  @Post('e2ee/keys')
  @HttpCode(HttpStatus.OK)
  uploadKeys(
    @Tenant() ctx: TenantContext,
    @Body(new ZodValidationPipe(UploadPreKeysSchema))
    body: ReturnType<typeof UploadPreKeysSchema.parse>,
  ) {
    return this.e2ee.uploadKeys(ctx.orgId, ctx.userId, body);
  }

  @Get('e2ee/keys/:userId')
  fetchBundle(@Tenant() ctx: TenantContext, @Param('userId') userId: string) {
    return this.e2ee.fetchBundle(ctx.orgId, userId);
  }

  @Post('messaging/media/presign-upload')
  @HttpCode(HttpStatus.OK)
  async presignUpload(
    @Tenant() ctx: TenantContext,
    @Body(new ZodValidationPipe(PresignUploadSchema))
    body: ReturnType<typeof PresignUploadSchema.parse>,
  ) {
    const ext = body.file_ext.replace(/[^a-zA-Z0-9]/g, '') || 'bin';
    const mediaKey = `orgs/${ctx.orgId}/chat-media/${randomUUID()}.${ext}`;
    const uploadUrl = await this.storage.getSignedUploadUrl(mediaKey, body.content_type, 900);
    return {
      media_key: mediaKey,
      upload_url: uploadUrl,
      expires_in_sec: 900,
    };
  }

  @Get('messaging/media/presign-download')
  async presignDownload(@Tenant() ctx: TenantContext, @Query('key') key: string) {
    const prefix = `orgs/${ctx.orgId}/`;
    if (!key || !key.startsWith(prefix)) {
      return { error: { code: 'FORBIDDEN_MEDIA_KEY', message: 'Invalid media key for tenant.' } };
    }
    const downloadUrl = await this.storage.getSignedDownloadUrl(key, 900);
    return {
      media_key: key,
      download_url: downloadUrl,
      expires_in_sec: 900,
    };
  }
}
