import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, IsUUID, Length, Max, Min } from 'class-validator';
import { MAX_MEDIA_BYTES } from '../media.constants';

export class CreateMediaUploadDto {
  @ApiProperty({ description: 'Leçon à laquelle rattacher le fichier' })
  @IsUUID('4', { message: 'Leçon invalide' })
  lessonId!: string;

  @ApiProperty({ example: 'module-1-introduction.mp4' })
  @IsString()
  @Length(1, 180)
  filename!: string;

  @ApiProperty({ example: 'video/mp4' })
  @IsString()
  @Length(3, 120)
  contentType!: string;

  @ApiProperty({ example: 48_000_000 })
  @IsInt()
  @Min(1)
  @Max(MAX_MEDIA_BYTES, { message: 'Fichier trop volumineux' })
  sizeBytes!: number;
}

export class CompleteMediaUploadDto {
  @ApiPropertyOptional({ description: 'Durée de la vidéo en secondes (lue par le navigateur)' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(24 * 60 * 60)
  durationSec?: number;
}
