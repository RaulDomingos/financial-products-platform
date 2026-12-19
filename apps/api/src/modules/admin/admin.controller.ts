import { Body, Controller, Get, Header, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { ZodSerializerDto } from 'nestjs-zod';
import { Auth, type AuthContext } from '../../common/auth/auth-context';
import { PlatformAdminOnly } from '../../common/auth/route-policy';
import { Meta, type RequestMeta } from '../../common/http/request-meta';
import { AdminOrganizationsService } from './admin-organizations.service';
import { AdminUsersService } from './admin-users.service';
import {
  AdminOrganizationDto,
  AdminOrganizationsPageDto,
  AdminOrganizationsQueryDto,
  AdminResetMfaDto,
  OrganizationIdParamsDto,
  UpdateOrganizationStatusDto,
  UserIdParamsDto,
} from './admin.dto';

/**
 * Platform operator endpoints (ADR-010). The policy is declared once on the
 * class, so a route added here later is protected without remembering to
 * annotate it. None of them returns tenant data.
 */
@ApiTags('platform-admin')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'Platform administrator access is required.' })
@PlatformAdminOnly()
@Controller('admin')
export class AdminController {
  constructor(
    private readonly organizations: AdminOrganizationsService,
    private readonly users: AdminUsersService,
  ) {}

  @Get('organizations')
  @Header('Cache-Control', 'no-store')
  @ZodSerializerDto(AdminOrganizationsPageDto)
  @ApiOperation({
    summary: 'List organizations with their member counts',
    description:
      'Oldest first, paged with `cursor`. Returns the organization record and a member count only: no members, products or audit entries.',
  })
  @ApiOkResponse({ type: AdminOrganizationsPageDto })
  listOrganizations(@Query() query: AdminOrganizationsQueryDto) {
    return this.organizations.list(query);
  }

  @Patch('organizations/:id/status')
  @ZodSerializerDto(AdminOrganizationDto)
  @ApiOperation({
    summary: 'Suspend or reactivate an organization',
    description:
      "Members keep their accounts but lose their active organization on their next request while it is suspended. The change is audited in the organization's own log. Asking for the current status changes nothing.",
  })
  @ApiOkResponse({ type: AdminOrganizationDto })
  @ApiNotFoundResponse({ description: 'No such organization.' })
  setStatus(
    @Auth() auth: AuthContext,
    @Param() params: OrganizationIdParamsDto,
    @Body() body: UpdateOrganizationStatusDto,
    @Meta() meta: RequestMeta,
  ) {
    return this.organizations.setStatus(auth, params.id, body.status, meta);
  }

  @Post('users/:id/mfa/reset')
  @HttpCode(204)
  @ApiOperation({
    summary: "Reset a user's two-step verification",
    description:
      'For a user who lost both their authenticator and their recovery codes. Requires a written reason, which is stored in the audit log. Removes the secret and recovery codes, signs the user out everywhere and emails them. Cannot target your own account.',
  })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ description: 'No such user.' })
  @ApiConflictResponse({ description: 'mfa-not-enabled' })
  @ApiUnprocessableEntityResponse({ description: 'cannot-reset-own-mfa' })
  async resetMfa(
    @Auth() auth: AuthContext,
    @Param() params: UserIdParamsDto,
    @Body() body: AdminResetMfaDto,
    @Meta() meta: RequestMeta,
  ): Promise<void> {
    await this.users.resetMfa(auth, params.id, body.reason, meta);
  }
}
