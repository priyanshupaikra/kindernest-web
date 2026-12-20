import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Injectable, Logger } from '@nestjs/common';
import { createSignedMediaUrl } from '../security/crypto.util';

@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  private readonly client: S3Client | null;
  private readonly bucket: string;

  constructor() {
    const endpoint = process.env.S3_ENDPOINT?.trim();
    const bucket = process.env.S3_BUCKET?.trim();
    const accessKeyId = process.env.S3_ACCESS_KEY_ID?.trim();
    const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY?.trim();

    this.bucket = bucket || '';

    if (endpoint && bucket && accessKeyId && secretAccessKey) {
      this.client = new S3Client({
        region: process.env.S3_REGION?.trim() || 'auto',
        endpoint,
        credentials: { accessKeyId, secretAccessKey },
        forcePathStyle: true,
        requestChecksumCalculation: 'WHEN_REQUIRED',
        responseChecksumValidation: 'WHEN_REQUIRED',
      });
      this.logger.log(`S3/R2 storage initialized for bucket "${bucket}"`);
    } else {
      this.client = null;
      this.logger.warn(
        'S3/R2 env vars not fully configured; falling back to local HMAC media URLs.',
      );
    }
  }

  isConfigured(): boolean {
    return this.client !== null;
  }

  async getSignedUploadUrl(
    key: string,
    contentType: string,
    ttlSeconds = 900,
  ): Promise<string> {
    if (!this.client) {
      return createSignedMediaUrl(`upload/${key}`, ttlSeconds);
    }

    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ContentType: contentType,
    });
    return getSignedUrl(this.client, command, { expiresIn: ttlSeconds });
  }

  async getSignedDownloadUrl(key: string, ttlSeconds = 900): Promise<string> {
    if (!this.client) {
      return createSignedMediaUrl(key, ttlSeconds);
    }

    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: key,
    });
    return getSignedUrl(this.client, command, { expiresIn: ttlSeconds });
  }

  async refreshUrlIfManaged(rawUrl: unknown, ttlSeconds = 900): Promise<string> {
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) return '';
    const trimmed = rawUrl.trim();
    const orgIdx = trimmed.indexOf('/orgs/');
    if (
      orgIdx !== -1 &&
      (trimmed.includes('X-Amz-Signature') || trimmed.includes('r2.cloudflarestorage.com'))
    ) {
      const afterSlash = trimmed.slice(orgIdx + 1);
      const s3Key = afterSlash.split('?')[0];
      if (s3Key) {
        return this.getSignedDownloadUrl(decodeURIComponent(s3Key), ttlSeconds);
      }
    }
    return trimmed;
  }

  async headObject(
    key: string,
  ): Promise<{ exists: boolean; contentLength?: number; contentType?: string }> {
    if (!this.client) {
      return { exists: true };
    }

    try {
      const res = await this.client.send(
        new HeadObjectCommand({
          Bucket: this.bucket,
          Key: key,
        }),
      );
      return {
        exists: true,
        contentLength: res.ContentLength,
        contentType: res.ContentType,
      };
    } catch {
      return { exists: false };
    }
  }

  async putObject(key: string, body: Buffer, contentType: string): Promise<void> {
    if (!this.client) return;
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
      }),
    );
  }

  async deleteObject(key: string): Promise<void> {
    if (!this.client) return;
    await this.client.send(
      new DeleteObjectCommand({
        Bucket: this.bucket,
        Key: key,
      }),
    );
  }
}
