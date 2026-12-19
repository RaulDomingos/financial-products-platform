import { Body, Controller, Delete, Get, Header, HttpCode, Param, Patch } from '@nestjs/common';
import {
  ApiBearerAuth,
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
import { RequirePermission } from '../../common/auth/route-policy';
import { Meta, type RequestMeta } from '../../common/http/request-meta';
import {
  MemberDto,
  MemberParamsDto,
  OrganizationDto,
  UpdateMemberRoleDto,
  UpdateOrganizationDto,
} from './organizations.dto';
import { OrganizationsService } from './organizations.service';

/** Everything here acts on the caller's ACTIVE organization; none of it takes an organization id. */
@ApiTags('organization')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'The role in the active organization does not grant this.' })
@Controller('organization')
export class OrganizationsController {
  constructor(private readonly organizations: OrganizationsService) {}

  @Get()
  @RequirePermission('organization:read')
  @ZodSerializerDto(OrganizationDto)
  @ApiOperation({ summary: 'The active organization and its settings' })
  @ApiOkResponse({ type: OrganizationDto })
  get(@Auth() auth: AuthContext) {
    return this.organizations.getCurrent(auth);
  }

  @Patch()
  @RequirePermission('organization:update')
  @ZodSerializerDto(OrganizationDto)
  @ApiOperation({
    summary: 'Rename the organization or change its settings',
    description:
      'Partial settings are merged with the current ones. Status, slug and id cannot be changed here. The change is audited with the previous and new values.',
  })
  @ApiOkResponse({ type: OrganizationDto })
  update(
    @Auth() auth: AuthContext,
    @Body() body: UpdateOrganizationDto,
    @Meta() meta: RequestMeta,
  ) {
    return this.organizations.update(auth, body, meta);
  }

  @Get('members')
  @Header('Cache-Control', 'no-store')
  @RequirePermission('members:read')
  @ApiOperation({ summary: 'Members of the active organization and their roles' })
  @ApiOkResponse({ type: MemberDto, isArray: true })
  members(@Auth() auth: AuthContext) {
    return this.organizations.listMembers(auth);
  }

  @Patch('members/:userId/role')
  @RequirePermission('members:manage')
  @ZodSerializerDto(MemberDto)
  @ApiOperation({
    summary: "Change a member's role",
    description:
      "Takes effect on the member's next request. The last administrator cannot be demoted.",
  })
  @ApiOkResponse({ type: MemberDto })
  @ApiNotFoundResponse({ description: 'Not a member of this organization (or no such user).' })
  @ApiUnprocessableEntityResponse({ description: 'last-administrator' })
  changeRole(
    @Auth() auth: AuthContext,
    @Param() params: MemberParamsDto,
    @Body() body: UpdateMemberRoleDto,
    @Meta() meta: RequestMeta,
  ) {
    return this.organizations.changeRole(auth, params.userId, body.role, meta);
  }

  @Delete('members/:userId')
  @HttpCode(204)
  @RequirePermission('members:manage')
  @ApiOperation({
    summary: 'Remove a member',
    description: 'Also lets an administrator leave, unless they are the last one.',
  })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ description: 'Not a member of this organization (or no such user).' })
  @ApiUnprocessableEntityResponse({ description: 'last-administrator' })
  async removeMember(
    @Auth() auth: AuthContext,
    @Param() params: MemberParamsDto,
    @Meta() meta: RequestMeta,
  ): Promise<void> {
    await this.organizations.removeMember(auth, params.userId, meta);
  }
}
