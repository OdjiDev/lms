import { Body, Controller, Get, NotFoundException, Param, Patch } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CourseStatus } from '@prisma/client';
import { Tenant } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { TenantContext } from '../../common/types/request';
import { PrismaService } from '../../prisma/prisma.service';
import { UpdateOrganizationDto } from './dto/organization.dto';

@ApiTags('organizations')
@ApiBearerAuth()
@Controller('organizations')
export class OrganizationsController {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Vitrine publique d'une organisation : sert la page d'inscription
   * autonome des apprenants (/join/:slug). Aucune donnée sensible.
   */
  @Public()
  @Get('public/:slug')
  async publicBySlug(@Param('slug') slug: string) {
    const organization = await this.prisma.organization.findUnique({
      where: { slug },
      select: {
        id: true,
        name: true,
        slug: true,
        logoUrl: true,
        locale: true,
        isActive: true,
        _count: {
          select: { courses: { where: { status: CourseStatus.PUBLISHED } } },
        },
      },
    });

    if (!organization || !organization.isActive) {
      throw new NotFoundException("Cette organisation n'existe pas ou n'accepte plus d'inscription");
    }

    return {
      id: organization.id,
      name: organization.name,
      slug: organization.slug,
      logoUrl: organization.logoUrl,
      locale: organization.locale,
      courseCount: organization._count.courses,
      registrationOpen: true,
    };
  }

  @Get('current')
  current(@Tenant() tenant: TenantContext) {
    return this.prisma.organization.findUniqueOrThrow({
      where: { id: tenant.organizationId },
      select: {
        id: true,
        name: true,
        slug: true,
        logoUrl: true,
        locale: true,
        createdAt: true,
        _count: { select: { memberships: true, courses: true } },
      },
    });
  }

  @Roles('OWNER', 'ADMIN')
  @Patch('current')
  update(@Tenant() tenant: TenantContext, @Body() dto: UpdateOrganizationDto) {
    return this.prisma.organization.update({
      where: { id: tenant.organizationId },
      data: dto,
      select: { id: true, name: true, slug: true, logoUrl: true, locale: true },
    });
  }
}
