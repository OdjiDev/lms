'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  completeMediaUploadAction,
  deleteMediaAction,
  requestMediaUploadAction,
} from '@/app/actions';
import type { LessonMedia, LessonType, MediaUploadTicket } from '@/lib/types';

const LIMITS: Record<string, number> = {
  'video/mp4': 500 * 1024 * 1024,
  'video/webm': 500 * 1024 * 1024,
  'application/pdf': 25 * 1024 * 1024,
  'image/jpeg': 10 * 1024 * 1024,
  'image/png': 10 * 1024 * 1024,
  'image/webp': 10 * 1024 * 1024,
};

const FALLBACK_TYPES: Record<string, string> = {
  mp4: 'video/mp4',
  webm: 'video/webm',
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} Mo`;
}

function contentTypeOf(file: File): string {
  if (file.type && LIMITS[file.type]) return file.type;
  const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
  return FALLBACK_TYPES[extension] ?? file.type;
}

/** Lit la durée d'une vidéo côté navigateur (sans la téléverser). */
function readVideoDuration(file: File): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    const finish = (value: number) => {
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(value) && value > 0 ? Math.round(value) : 0);
    };
    video.preload = 'metadata';
    video.onloadedmetadata = () => finish(video.duration);
    video.onerror = () => finish(0);
    video.src = url;
  });
}

function putFile(ticket: MediaUploadTicket, file: File, onProgress: (pct: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(ticket.method, ticket.uploadUrl, true);
    for (const [name, value] of Object.entries(ticket.headers)) {
      xhr.setRequestHeader(name, value);
    }
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new Error(`Le stockage a refusé le fichier (${xhr.status}).`));
    };
    xhr.onerror = () => reject(new Error('Transfert interrompu. Vérifiez le stockage média.'));
    xhr.send(file);
  });
}

export function LessonMediaUploader({
  courseId,
  lessonId,
  lessonType,
  media,
}: {
  courseId: string;
  lessonId: string;
  lessonType: LessonType;
  media: LessonMedia | null | undefined;
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const isVideo = lessonType === 'VIDEO';
  if (lessonType !== 'VIDEO' && lessonType !== 'FILE') return null;

  const accept = isVideo ? 'video/mp4,video/webm' : 'application/pdf,image/jpeg,image/png,image/webp';

  async function onFile(file: File) {
    setError(null);

    const contentType = contentTypeOf(file);
    if (!LIMITS[contentType]) {
      setError(isVideo ? 'Formats acceptés : MP4 ou WebM.' : 'Formats acceptés : PDF, JPEG, PNG, WebP.');
      return;
    }
    if (file.size > LIMITS[contentType]) {
      setError(`Fichier trop volumineux (${formatSize(LIMITS[contentType])} maximum).`);
      return;
    }

    setBusy(true);
    setProgress(0);
    try {
      const durationSec = isVideo ? await readVideoDuration(file) : undefined;

      const created = await requestMediaUploadAction({
        lessonId,
        filename: file.name,
        contentType,
        sizeBytes: file.size,
      });
      if (created.error || !created.ticket) {
        setError(created.error ?? 'Impossible de préparer le téléversement.');
        return;
      }

      await putFile(created.ticket, file, setProgress);

      const completed = await completeMediaUploadAction({
        assetId: created.ticket.asset.id,
        courseId,
        durationSec: durationSec || undefined,
      });
      if (completed.error) {
        setError(completed.error);
        return;
      }

      setProgress(100);
      router.refresh();
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : 'Téléversement impossible.');
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  async function onDelete() {
    if (!media) return;
    if (!window.confirm(`Supprimer « ${media.filename} » ?`)) return;

    setError(null);
    setBusy(true);
    try {
      const result = await deleteMediaAction({ assetId: media.id, courseId });
      if (result.error) {
        setError(result.error);
        return;
      }
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      {media ? (
        <span
          className="max-w-56 truncate text-[11px] text-ink-500"
          title={`${media.filename} — ${formatSize(media.sizeBytes)}`}
        >
          {media.filename} · {formatSize(media.sizeBytes)}
        </span>
      ) : null}

      <input
        ref={inputRef}
        type="file"
        accept={accept}
        className="sr-only"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void onFile(file);
        }}
      />

      <button
        type="button"
        className="shrink-0 text-xs font-semibold text-ink-700 underline hover:text-ink-900 disabled:opacity-50"
        disabled={busy}
        onClick={() => inputRef.current?.click()}
      >
        {progress !== null && progress < 100
          ? `Envoi ${progress} %`
          : media
            ? 'Remplacer'
            : isVideo
              ? 'Ajouter la vidéo'
              : 'Ajouter un fichier'}
      </button>

      {media ? (
        <button
          type="button"
          className="shrink-0 text-xs font-semibold text-red-600 hover:underline disabled:opacity-50"
          disabled={busy}
          onClick={() => void onDelete()}
        >
          Retirer
        </button>
      ) : null}

      {progress !== null && progress < 100 ? (
        <span className="h-1 w-24 overflow-hidden rounded-full bg-black/10">
          <span
            className="block h-full bg-ink-900 transition-all"
            style={{ width: `${progress}%` }}
          />
        </span>
      ) : null}

      {error ? <span className="w-full text-[11px] font-medium text-red-700">{error}</span> : null}
    </div>
  );
}
