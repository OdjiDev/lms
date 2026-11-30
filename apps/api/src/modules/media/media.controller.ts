import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { CurrentUser, Tenant } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { SkipTenant } from '../../common/decorators/skip-tenant.decorator';
import type { AuthUser, TenantContext } from '../../common/types/request';
import { MediaService } from './media.service';
import { CompleteMediaUploadDto, CreateMediaUploadDto } from './dto/media.dto';

interface SignedQuery {
  mode?: string;
  expires?: string;
  sig?: string;
  download?: string;
}

@ApiTags('media')
@ApiBearerAuth()
@Controller('media')
export class MediaController {
  constructor(private readonly media: MediaService) {}

  /** Crée un emplacement et une URL de dépôt (présignée S3 ou signée locale). */
  @Roles('OWNER', 'ADMIN', 'INSTRUCTOR')
  @Post('uploads')
  createUpload(
    @Tenant() tenant: TenantContext,
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateMediaUploadDto,
  ) {
    return this.media.createUpload(tenant, user.id, dto);
  }

  /** Confirme le dépôt et rattache le fichier à la leçon. */
  @Roles('OWNER', 'ADMIN', 'INSTRUCTOR')
  @Post(':id/complete')
  complete(
    @Tenant() tenant: TenantContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CompleteMediaUploadDto,
  ) {
    return this.media.complete(tenant, id, dto);
  }

  /** URL de lecture temporaire (membre inscrit ou staff). */
  @Get(':id/url')
  download(
    @Tenant() tenant: TenantContext,
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.media.download(tenant, user.id, id);
  }

  @Roles('OWNER', 'ADMIN', 'INSTRUCTOR')
  @Delete(':id')
  remove(@Tenant() tenant: TenantContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.media.remove(tenant, id);
  }

  // ─────────── Stockage local : URLs signées appelées par le navigateur ───────────

  @Public()
  @SkipTenant()
  @Put('blobs/:key')
  uploadBlob(
    @Param('key') key: string,
    @Query() query: SignedQuery,
    @Req() request: Request,
  ) {
    return this.media.handleLocalUpload(key, query, request);
  }

  @Public()
  @SkipTenant()
  @Get('blobs/:key')
  readBlob(
    @Param('key') key: string,
    @Query() query: SignedQuery,
    @Res() response: Response,
  ) {
    return this.media.handleLocalBlob(key, query, response);
  }
}
