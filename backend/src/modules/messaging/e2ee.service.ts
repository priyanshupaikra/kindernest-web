import { HttpStatus, Injectable } from '@nestjs/common';
import { ApiException } from '../../common/errors/api-error';
import { RedisService } from '../../common/redis/redis.service';

export interface PreKeyBundleUpload {
  identity_key: string;
  signed_pre_key: string;
  signed_pre_key_sig: string;
  one_time_pre_keys: Array<{ key_id: number; public_key: string }>;
}

export interface StoredKeyBundle {
  user_id: string;
  organization_id: string;
  identity_key: string;
  signed_pre_key: string;
  signed_pre_key_sig: string;
  updated_at: string;
}

const BUNDLE_TTL_SEC = 90 * 86400;

@Injectable()
export class E2eeService {
  constructor(private readonly redis: RedisService) {}

  private bundleKey(orgId: string, userId: string) {
    return `e2ee:bundle:${orgId}:${userId}`;
  }

  private opkKey(orgId: string, userId: string) {
    return `e2ee:opk:${orgId}:${userId}`;
  }

  async uploadKeys(orgId: string, userId: string, input: PreKeyBundleUpload) {
    const bundle: StoredKeyBundle = {
      user_id: userId,
      organization_id: orgId,
      identity_key: input.identity_key,
      signed_pre_key: input.signed_pre_key,
      signed_pre_key_sig: input.signed_pre_key_sig,
      updated_at: new Date().toISOString(),
    };
    await this.redis.set(this.bundleKey(orgId, userId), JSON.stringify(bundle), BUNDLE_TTL_SEC);

    for (const opk of input.one_time_pre_keys) {
      await this.redis.rpush(this.opkKey(orgId, userId), JSON.stringify(opk), BUNDLE_TTL_SEC);
    }

    return {
      user_id: userId,
      uploaded_one_time_keys: input.one_time_pre_keys.length,
      updated_at: bundle.updated_at,
    };
  }

  async fetchBundle(orgId: string, targetUserId: string) {
    const raw = await this.redis.get(this.bundleKey(orgId, targetUserId));
    if (!raw) {
      throw new ApiException(
        HttpStatus.NOT_FOUND,
        'NOT_FOUND',
        'Recipient has not published E2EE pre-keys.',
      );
    }
    const bundle = JSON.parse(raw) as StoredKeyBundle;
    const rawOpk = await this.redis.lpop(this.opkKey(orgId, targetUserId));
    const oneTimePreKey = rawOpk ? (JSON.parse(rawOpk) as { key_id: number; public_key: string }) : null;

    return {
      user_id: bundle.user_id,
      identity_key: bundle.identity_key,
      signed_pre_key: bundle.signed_pre_key,
      signed_pre_key_sig: bundle.signed_pre_key_sig,
      one_time_pre_key: oneTimePreKey,
    };
  }
}
