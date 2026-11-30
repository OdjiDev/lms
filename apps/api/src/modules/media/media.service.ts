import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  PayloadTooLargeException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Role, type MediaAsset } from '@prisma/client';
import { basename } from 'node:path';
import { randomUUID } from 'node:crypto';
import { unlink } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Request, Response } from 'express';
import { PrismaService } from '../../prisma/prisma.service';
import type { TenantContext } from '../../common/types/request';
import { MAX_MEDIA_BYTES, MEDIA_RULES, formatBytes } from './media.constants';
import { createStorage, type StorageAdapter } from './storage/storage.factory';
import type { CompleteMediaUploadDto, CreateMediaUploadDto } from './dto/media.dto';

const STAFF_ROLES: Role[] = ['OWNER', 'ADMIN', 'INSTRUCTOR'];

@Injectable()
export class MediaService implements OnModuleInit {
  private readonly logger = new Logger(MediaService.name);
  private readonly storage: StorageAdapter;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
  ) {
    this.storage = createStorage(config);
  }

  async onModuleInit(): Promise<void> {
    try {
      await this.storage.ensureReady?.();
      this.logger.log(`Stockage média prêt (${this.storage.name})`);
    } catch (error) {
      this.logger.warn(
        `Stockage média indisponible : ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  // ─────────────────────────── Téléversement ───────────────────────────

  async createUpload(tenant: TenantContext, userId: string, dto: CreateMediaUploadDto) {
    const contentType = dto.contentType.trim().toLowerCase();
    const rule = MEDIA_RULES[contentType];

    if (!rule) {
      throw new BadRequestException(
        'Format non pris en charge. Formats acceptés : MP4, WebM, PDF, JPEG, PNG, WebP.',
      );
    }
    if (dto.sizeBytes > rule.maxBytes) {
      throw new BadRequestException(
        `${rule.label} : ${formatBytes(rule.maxBytes)} maximum.`,
      );
    }

    const lesson = await this.prisma.lesson.findFirst({
      where: {
        id: dto.lessonId,
        module: { course: { organizationId: tenant.organizationId } },
      },
      select: { id: true, type: true },
    });
    if (!lesson) throw new NotFoundException('Leçon introuvable');

    if (!rule.lessonTypes.includes(lesson.type)) {
      throw new BadRequestException(
        lesson.type === 'VIDEO'
          ? 'Cette leçon vidéo attend un fichier MP4 ou WebM.'
          : 'Cette leçon de type ressource attend un PDF ou une image.',
      );
    }

    // Un seul téléversement en cours par leçon.
    const stale = await this.prisma.mediaAsset.findMany({
      where: { lessonId: lesson.id, status: 'PENDING' },
      select: { id: true, storageKey: true },
    });
    if (stale.length > 0) {
      await this.prisma.mediaAsset.deleteMany({
        where: { id: { in: stale.map((item) => item.id) } },
      });
      await Promise.all(
        stale.map((item) => this.storage.delete(item.storageKey).catch(() => undefined)),
      );
    }

    const id = randomUUID();
    const storageKey = `${tenant.organizationId}-${id}`;

    const asset = await this.prisma.mediaAsset.create({
      data: {
        id,
        organizationId: tenant.organizationId,
        lessonId: lesson.id,
        uploadedById: userId,
        storageKey,
        filename: sanitizeFilename(dto.filename),
        contentType,
        sizeBytes: dto.sizeBytes,
      },
    });

    const target = await this.storage.createUploadTarget({ key: storageKey, contentType });

    return {
      asset: this.serialize(asset),
      uploadUrl: target.url,
      method: 'PUT' as const,
      headers: { 'Content-Type': target.contentType },
      expiresAt: target.expiresAt.toISOString(),
    };
  }

  async complete(tenant: TenantContext, id: string, dto: CompleteMediaUploadDto) {
    const asset = await this.findOwned(tenant, id);
    if (asset.status === 'READY') return this.serialize(asset);

    const head = await this.storage.head(asset.storageKey);
    if (!head) {
      throw new BadRequestException(
        'Le fichier n’a pas été reçu. Relancez le téléversement.',
      );
    }
    if (head.sizeBytes === 0) {
      await this.storage.delete(asset.storageKey).catch(() => undefined);
      await this.prisma.mediaAsset.delete({ where: { id: asset.id } });
      throw new BadRequestException('Le fichier reçu est vide.');
    }

    const previous = asset.lessonId
      ? await this.prisma.mediaAsset.findFirst({
          where: {
            lessonId: asset.lessonId,
            status: 'READY',
            id: { not: asset.id },
          },
          select: { id: true, storageKey: true },
        })
      : null;

    const updated = await this.prisma.$transaction(async (tx) => {
      const next = await tx.mediaAsset.update({
        where: { id: asset.id },
        data: { status: 'READY', sizeBytes: head.sizeBytes },
      });

      if (previous) {
        await tx.mediaAsset.delete({ where: { id: previous.id } });
      }

      if (dto.durationSec !== undefined && asset.lessonId) {
        const lesson = await tx.lesson.findUnique({
          where: { id: asset.lessonId },
          select: { type: true },
        });
        if (lesson?.type === 'VIDEO') {
          await tx.lesson.update({
            where: { id: asset.lessonId },
            data: { durationSec: dto.durationSec },
          });
        }
      }

      return next;
    });

    if (previous) {
      await this.storage.delete(previous.storageKey).catch((error: unknown) => {
        this.logger.warn(
          `Ancien média non supprimé (${previous.storageKey}) : ${String(error)}`,
        );
      });
    }

    return this.serialize(updated);
  }

  // ───────────────────────────── Lecture ──────────────────────────────

  async download(tenant: TenantContext, userId: string, id: string) {
    const asset = await this.prisma.mediaAsset.findFirst({
      where: { id, organizationId: tenant.organizationId, status: 'READY' },
      include: {
        lesson: { select: { module: { select: { courseId: true } } } },
      },
    });
    if (!asset) throw new NotFoundException('Média introuvable');

    if (!STAFF_ROLES.includes(tenant.role)) {
      const courseId = asset.lesson?.module.courseId;
      if (!courseId) {
        throw new ForbiddenException('Ce média n’est pas accessible.');
      }
      const enrollment = await this.prisma.enrollment.findUnique({
        where: { courseId_userId: { courseId, userId } },
        select: { id: true },
      });
      if (!enrollment) {
        throw new ForbiddenException('Inscrivez-vous au cours pour accéder à ce média.');
      }
    }

    const disposition = asset.contentType === 'application/pdf' ? 'attachment' : 'inline';
    const target = await this.storage.createDownloadUrl({
      key: asset.storageKey,
      filename: asset.filename,
      contentType: asset.contentType,
      disposition,
    });

    return {
      url: target.url,
      filename: asset.filename,
      contentType: asset.contentType,
      sizeBytes: asset.sizeBytes,
      expiresAt: target.expiresAt.toISOString(),
    };
  }

  async remove(tenant: TenantContext, id: string) {
    const asset = await this.findOwned(tenant, id);
    await this.prisma.mediaAsset.delete({ where: { id: asset.id } });
    await this.storage.delete(asset.storageKey).catch((error: unknown) => {
      this.logger.warn(`Objet non supprimé (${asset.storageKey}) : ${String(error)}`);
    });
    return { success: true as const };
  }

  // ─────────────────── URLs signées (stockage local) ───────────────────

  /** Réception d'un PUT direct du navigateur (mode local). */
  async handleLocalUpload(
    key: string,
    query: { mode?: string; expires?: string; sig?: string },
    request: Request,
  ): Promise<void> {
    const local = this.requireLocalStorage();
    const expires = Number(query.expires);

    if (
      query.mode !== 'put' ||
      !local.verifyLocalUrl?.({
        key,
        mode: 'put',
        expires,
        signature: query.sig ?? '',
      })
    ) {
      throw new ForbiddenException('Lien de téléversement invalide ou expiré');
    }

    const asset = await this.prisma.mediaAsset.findUnique({ where: { storageKey: key } });
    if (!asset || asset.status !== 'PENDING') {
      throw new NotFoundException('Téléversement introuvable');
    }

    const rule = MEDIA_RULES[asset.contentType];
    const maxBytes = Math.min(rule?.maxBytes ?? MAX_MEDIA_BYTES, MAX_MEDIA_BYTES);
    const declared = Number(request.headers['content-length'] ?? 0);
    if (declared > maxBytes) {
      throw new PayloadTooLargeException(
        `Fichier trop volumineux (${formatBytes(maxBytes)} maximum).`,
      );
    }

    const path = await local.prepare(key);
    let received = 0;

    const limiter = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        received += chunk.length;
        if (received > maxBytes) {
          callback(
            new PayloadTooLargeException(
              `Fichier trop volumineux (${formatBytes(maxBytes)} maximum).`,
            ),
          );
          return;
        }
        callback(null, chunk);
      },
    });

    try {
      await pipeline(request, limiter, createWriteStream(path));
    } catch (error) {
      await unlink(path).catch(() => undefined);
      throw error;
    }

    if (received === 0) {
      await unlink(path).catch(() => undefined);
      throw new BadRequestException('Le fichier reçu est vide.');
    }
  }

  /** Lecture d'un objet signé (mode local), avec support des requêtes Range. */
  async handleLocalBlob(
    key: string,
    query: { mode?: string; expires?: string; sig?: string; download?: string },
    response: Response,
  ): Promise<void> {
    const local = this.requireLocalStorage();
    const expires = Number(query.expires);

    if (
      query.mode !== 'get' ||
      !local.verifyLocalUrl?.({
        key,
        mode: 'get',
        expires,
        signature: query.sig ?? '',
      })
    ) {
      throw new ForbiddenException('Lien de lecture invalide ou expiré');
    }

    const asset = await this.prisma.mediaAsset.findUnique({ where: { storageKey: key } });
    if (!asset || asset.status !== 'READY') {
      throw new NotFoundException('Média introuvable');
    }

    const attachment = query.download === '1' || asset.contentType === 'application/pdf';
    response.setHeader('Content-Type', asset.contentType);
    response.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    response.setHeader('Cache-Control', 'private, max-age=300');
    response.setHeader(
      'Content-Disposition',
      contentDisposition(attachment ? 'attachment' : 'inline', asset.filename),
    );

    const path = local.localPath?.(key);
    if (!path) throw new NotFoundException('Média introuvable');

    response.sendFile(path, (error) => {
      if (error && !response.headersSent) {
        response.status(404).json({ message: 'Fichier introuvable sur le stockage' });
      }
    });
  }

  // ───────────────────────────── Helpers ──────────────────────────────

  /**
   * Supprime les fichiers d'une leçon, d'un module ou d'un cours avant la
   * suppression en cascade (sinon les objets restent orphelins dans le bucket).
   */
  async purgeAssets(scope: { lessonId?: string; moduleId?: string; courseId?: string }) {
    const assets = await this.prisma.mediaAsset.findMany({
      where: scope.lessonId
        ? { lessonId: scope.lessonId }
        : scope.moduleId
          ? { lesson: { moduleId: scope.moduleId } }
          : { lesson: { module: { courseId: scope.courseId } } },
      select: { id: true, storageKey: true },
    });
    if (assets.length === 0) return;

    await this.prisma.mediaAsset.deleteMany({
      where: { id: { in: assets.map((asset) => asset.id) } },
    });
    await Promise.all(
      assets.map((asset) =>
        this.storage.delete(asset.storageKey).catch((error: unknown) => {
          this.logger.warn(`Objet non supprimé (${asset.storageKey}) : ${String(error)}`);
        }),
      ),
    );
  }

  private async findOwned(tenant: TenantContext, id: string): Promise<MediaAsset> {
    const asset = await this.prisma.mediaAsset.findFirst({
      where: { id, organizationId: tenant.organizationId },
    });
    if (!asset) throw new NotFoundException('Média introuvable');
    return asset;
  }

  private requireLocalStorage(): StorageAdapter & {
    verifyLocalUrl: NonNullable<StorageAdapter['verifyLocalUrl']>;
    localPath: NonNullable<StorageAdapter['localPath']>;
    prepare: (key: string) => Promise<string>;
  } {
    const local = this.storage as StorageAdapter & { prepare?: (key: string) => Promise<string> };
    if (local.name !== 'local' || !local.verifyLocalUrl || !local.localPath || !local.prepare) {
      throw new NotFoundException('Route disponible uniquement avec le stockage local');
    }
    return local as StorageAdapter & {
      verifyLocalUrl: NonNullable<StorageAdapter['verifyLocalUrl']>;
      localPath: NonNullable<StorageAdapter['localPath']>;
      prepare: (key: string) => Promise<string>;
    };
  }

  private serialize(asset: MediaAsset) {
    return {
      id: asset.id,
      lessonId: asset.lessonId,
      filename: asset.filename,
      contentType: asset.contentType,
      sizeBytes: asset.sizeBytes,
      status: asset.status,
      createdAt: asset.createdAt,
    };
  }
}

function sanitizeFilename(value: string): string {
  const cleaned = basename(value)
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[\\/]/g, '-')
    .trim();
  return (cleaned || 'fichier').slice(0, 180);
}

function contentDisposition(disposition: 'inline' | 'attachment', filename: string): string {
  const ascii = filename
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E]/g, '_')
    .replace(/["\\]/g, '_');
  return `${disposition}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}
