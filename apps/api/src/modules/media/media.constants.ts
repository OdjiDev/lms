import { LessonType } from '@prisma/client';

/** Plafond global d'un objet média (500 Mo). */
export const MAX_MEDIA_BYTES = 500 * 1024 * 1024;

export interface MediaRule {
  maxBytes: number;
  lessonTypes: LessonType[];
  label: string;
}

/** Types acceptés et limites de taille. */
export const MEDIA_RULES: Record<string, MediaRule> = {
  'video/mp4': { maxBytes: MAX_MEDIA_BYTES, lessonTypes: ['VIDEO'], label: 'Vidéo MP4' },
  'video/webm': { maxBytes: MAX_MEDIA_BYTES, lessonTypes: ['VIDEO'], label: 'Vidéo WebM' },
  'application/pdf': {
    maxBytes: 25 * 1024 * 1024,
    lessonTypes: ['FILE'],
    label: 'Document PDF',
  },
  'image/jpeg': { maxBytes: 10 * 1024 * 1024, lessonTypes: ['FILE'], label: 'Image JPEG' },
  'image/png': { maxBytes: 10 * 1024 * 1024, lessonTypes: ['FILE'], label: 'Image PNG' },
  'image/webp': { maxBytes: 10 * 1024 * 1024, lessonTypes: ['FILE'], label: 'Image WebP' },
};

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} Mo`;
}
