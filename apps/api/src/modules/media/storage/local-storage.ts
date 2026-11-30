import { createHmac, timingSafeEqual } from 'node:crypto';
import { mkdir, stat, unlink } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';

export type StorageDriverName = 'local' | 's3';

export type SignedMode = 'put' | 'get';

export interface UploadTarget {
  url: string;
  method: 'PUT';
  contentType: string;
  expiresAt: Date;
}

export interface DownloadTarget {
  url: string;
  expiresAt: Date;
}

export interface StorageAdapter {
  readonly name: StorageDriverName;
  /** URL directe (présignée S3 ou signée HMAC en local) pour déposer un objet. */
  createUploadTarget(input: { key: string; contentType: string }): Promise<UploadTarget>;
  /** URL de lecture, avec nom de fichier pour les téléchargements. */
  createDownloadUrl(input: {
    key: string;
    filename: string;
    contentType: string;
    disposition: 'inline' | 'attachment';
  }): Promise<DownloadTarget>;
  /** Taille de l'objet, ou null s'il n'existe pas encore. */
  head(key: string): Promise<{ sizeBytes: number } | null>;
  delete(key: string): Promise<void>;
  /** Démarrage : crée le bucket / configure CORS en développement. */
  ensureReady?(): Promise<void>;
  /** Vérifie une URL locale signée (mode local uniquement). */
  verifyLocalUrl?(
    input: { key: string; mode: SignedMode; expires: number; signature: string },
  ): boolean;
  /** Chemin absolu du fichier local (mode local uniquement). */
  localPath?(key: string): string;
}

const KEY_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Stockage sur disque pour le développement : les URLs « présignées » sont
 * signées en HMAC et servies par l'API, avec la même sémantique que S3.
 */
export class LocalStorage implements StorageAdapter {
  readonly name = 'local' as const;

  constructor(
    private readonly options: {
      root: string;
      publicBaseUrl: string;
      secret: string;
      uploadTtlSec: number;
      downloadTtlSec: number;
    },
  ) {}

  async createUploadTarget(input: { key: string; contentType: string }): Promise<UploadTarget> {
    const expiresAt = new Date(Date.now() + this.options.uploadTtlSec * 1000);
    return {
      url: this.sign(input.key, 'put', expiresAt),
      method: 'PUT',
      contentType: input.contentType,
      expiresAt,
    };
  }

  async createDownloadUrl(input: {
    key: string;
    filename: string;
    contentType: string;
    disposition: 'inline' | 'attachment';
  }): Promise<DownloadTarget> {
    const expiresAt = new Date(Date.now() + this.options.downloadTtlSec * 1000);
    const url = new URL(this.sign(input.key, 'get', expiresAt));
    if (input.disposition === 'attachment') url.searchParams.set('download', '1');
    return { url: url.toString(), expiresAt };
  }

  async head(key: string): Promise<{ sizeBytes: number } | null> {
    try {
      const info = await stat(this.localPath(key));
      return { sizeBytes: info.size };
    } catch {
      return null;
    }
  }

  async delete(key: string): Promise<void> {
    await unlink(this.localPath(key)).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
  }

  async ensureReady(): Promise<void> {
    await mkdir(resolve(this.options.root), { recursive: true });
  }

  localPath(key: string): string {
    assertKey(key);
    const root = resolve(this.options.root);
    const path = resolve(root, key);
    if (path !== root && !path.startsWith(`${root}${sep}`)) {
      throw new Error('Clé de stockage invalide');
    }
    return path;
  }

  /** Crée le dossier parent avant une écriture directe. */
  async prepare(key: string): Promise<string> {
    const path = this.localPath(key);
    await mkdir(dirname(path), { recursive: true });
    return path;
  }

  verifyLocalUrl(input: {
    key: string;
    mode: SignedMode;
    expires: number;
    signature: string;
  }): boolean {
    if (!KEY_PATTERN.test(input.key)) return false;
    if (!Number.isFinite(input.expires) || input.expires * 1000 < Date.now()) return false;

    const expected = this.signature(input.key, input.mode, input.expires);
    const provided = Buffer.from(input.signature);
    const reference = Buffer.from(expected);
    return provided.length === reference.length && timingSafeEqual(provided, reference);
  }

  private sign(key: string, mode: SignedMode, expiresAt: Date): string {
    const expires = Math.floor(expiresAt.getTime() / 1000);
    const signature = this.signature(key, mode, expires);
    const base = `${this.options.publicBaseUrl.replace(/\/$/, '')}/media/blobs/${encodeURIComponent(key)}`;
    return `${base}?mode=${mode}&expires=${expires}&sig=${signature}`;
  }

  private signature(key: string, mode: SignedMode, expires: number): string {
    return createHmac('sha256', this.options.secret)
      .update(`${mode}:${key}:${expires}`)
      .digest('base64url');
  }
}

export function assertKey(key: string): void {
  if (!KEY_PATTERN.test(key)) {
    throw new Error('Clé de stockage invalide');
  }
}
