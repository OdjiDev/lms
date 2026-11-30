import type { ConfigService } from '@nestjs/config';
import { LocalStorage, type StorageAdapter } from './local-storage';
import { S3Storage } from './s3-storage';

export type { StorageAdapter } from './local-storage';

/**
 * Choisit le stockage média.
 * - `local` (défaut en dev) : disque + URLs signées HMAC.
 * - `s3` : bucket compatible S3 (Scaleway, R2, Garage, SeaweedFS, MinIO…).
 */
export function createStorage(config: ConfigService): StorageAdapter {
  const secret =
    config.get<string>('MEDIA_SIGNING_SECRET') ??
    config.get<string>('JWT_ACCESS_SECRET') ??
    'lms_media_dev_secret';

  const common = {
    uploadTtlSec: config.get<number>('MEDIA_UPLOAD_TTL_SEC') ?? 900,
    downloadTtlSec: config.get<number>('MEDIA_DOWNLOAD_TTL_SEC') ?? 3600,
  };

  if (config.get<string>('MEDIA_DRIVER') === 's3') {
    const endpoint = config.get<string>('S3_ENDPOINT');
    const accessKeyId = config.get<string>('S3_ACCESS_KEY_ID');
    const secretAccessKey = config.get<string>('S3_SECRET_ACCESS_KEY');

    if (!endpoint || !accessKeyId || !secretAccessKey) {
      throw new Error(
        'MEDIA_DRIVER=s3 requiert S3_ENDPOINT, S3_ACCESS_KEY_ID et S3_SECRET_ACCESS_KEY',
      );
    }

    const webOrigins = (config.get<string>('WEB_ORIGIN') ?? '')
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean);

    return new S3Storage({
      endpoint,
      region: config.get<string>('S3_REGION') ?? 'us-east-1',
      bucket: config.get<string>('S3_BUCKET') ?? 'lms-media',
      accessKeyId,
      secretAccessKey,
      forcePathStyle: config.get<boolean>('S3_FORCE_PATH_STYLE') ?? true,
      corsOrigins: webOrigins,
      autoSetup: config.get<boolean>('S3_AUTO_SETUP') ?? true,
      ...common,
    });
  }

  return new LocalStorage({
    root: config.get<string>('MEDIA_ROOT') ?? 'storage/media',
    publicBaseUrl:
      config.get<string>('MEDIA_PUBLIC_URL') ??
      `http://localhost:${config.get<number>('PORT') ?? 4000}/api/v1`,
    secret,
    ...common,
  });
}
