import { Logger } from '@nestjs/common';
import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutBucketCorsCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { DownloadTarget, StorageAdapter, UploadTarget } from './local-storage';

export interface S3StorageOptions {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
  uploadTtlSec: number;
  downloadTtlSec: number;
  /** Origines autorisées à déposer directement un fichier (CORS navigateur). */
  corsOrigins: string[];
  /** Crée le bucket et configure CORS au démarrage (dev). */
  autoSetup: boolean;
}

/** Stockage objet compatible S3 (Scaleway, R2, Garage, SeaweedFS, MinIO…). */
export class S3Storage implements StorageAdapter {
  readonly name = 's3' as const;
  private readonly logger = new Logger(S3Storage.name);
  private readonly client: S3Client;

  constructor(private readonly options: S3StorageOptions) {
    this.client = new S3Client({
      endpoint: options.endpoint,
      region: options.region,
      forcePathStyle: options.forcePathStyle,
      credentials: {
        accessKeyId: options.accessKeyId,
        secretAccessKey: options.secretAccessKey,
      },
      // Les checksums automatiques cassent les URLs présignées PUT.
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });
  }

  async createUploadTarget(input: { key: string; contentType: string }): Promise<UploadTarget> {
    const command = new PutObjectCommand({
      Bucket: this.options.bucket,
      Key: input.key,
      ContentType: input.contentType,
    });

    const url = await getSignedUrl(this.client, command, {
      expiresIn: this.options.uploadTtlSec,
      signableHeaders: new Set(['content-type']),
    });

    return {
      url,
      method: 'PUT',
      contentType: input.contentType,
      expiresAt: new Date(Date.now() + this.options.uploadTtlSec * 1000),
    };
  }

  async createDownloadUrl(input: {
    key: string;
    filename: string;
    contentType: string;
    disposition: 'inline' | 'attachment';
  }): Promise<DownloadTarget> {
    const command = new GetObjectCommand({
      Bucket: this.options.bucket,
      Key: input.key,
      ResponseContentType: input.contentType,
      ResponseContentDisposition: contentDisposition(input.disposition, input.filename),
    });

    const url = await getSignedUrl(this.client, command, {
      expiresIn: this.options.downloadTtlSec,
    });

    return { url, expiresAt: new Date(Date.now() + this.options.downloadTtlSec * 1000) };
  }

  async head(key: string): Promise<{ sizeBytes: number } | null> {
    try {
      const result = await this.client.send(
        new HeadObjectCommand({ Bucket: this.options.bucket, Key: key }),
      );
      return { sizeBytes: Number(result.ContentLength ?? 0) };
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
  }

  async delete(key: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({ Bucket: this.options.bucket, Key: key }),
    );
  }

  /** En développement : bucket + CORS pour les uploads directs du navigateur. */
  async ensureReady(): Promise<void> {
    if (!this.options.autoSetup) return;

    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.options.bucket }));
    } catch (error) {
      if (!isNotFound(error)) {
        this.logger.warn(`Bucket S3 injoignable : ${describe(error)}`);
        return;
      }
      try {
        await this.client.send(new CreateBucketCommand({ Bucket: this.options.bucket }));
        this.logger.log(`Bucket S3 « ${this.options.bucket} » créé`);
      } catch (createError) {
        this.logger.warn(`Création du bucket impossible : ${describe(createError)}`);
        return;
      }
    }

    try {
      await this.client.send(
        new PutBucketCorsCommand({
          Bucket: this.options.bucket,
          CORSConfiguration: {
            CORSRules: [
              {
                AllowedOrigins: this.options.corsOrigins.length
                  ? this.options.corsOrigins
                  : ['*'],
                AllowedMethods: ['GET', 'PUT', 'HEAD'],
                AllowedHeaders: ['*'],
                ExposeHeaders: ['ETag'],
                MaxAgeSeconds: 3600,
              },
            ],
          },
        }),
      );
    } catch (error) {
      this.logger.warn(`Configuration CORS du bucket impossible : ${describe(error)}`);
    }
  }
}

function contentDisposition(disposition: 'inline' | 'attachment', filename: string): string {
  const ascii = filename
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E]/g, '_')
    .replace(/["\\]/g, '_');
  return `${disposition}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

function isNotFound(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const candidate = error as { name?: string; $metadata?: { httpStatusCode?: number } };
  return (
    candidate.name === 'NotFound' ||
    candidate.name === 'NoSuchKey' ||
    candidate.$metadata?.httpStatusCode === 404
  );
}

function describe(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
