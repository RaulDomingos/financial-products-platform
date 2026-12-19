import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { ZodSerializerDto } from 'nestjs-zod';
import { Auth, type AuthContext } from '../../common/auth/auth-context';
import { RequirePermission } from '../../common/auth/route-policy';
import { Meta, type RequestMeta } from '../../common/http/request-meta';
import { CreateInvitationDto, InvitationDto, InvitationParamsDto } from './organizations.dto';
import { InvitationsService } from './invitations.service';

/** Managing the invitations of the caller's active organization. */
@ApiTags('invitations')
@ApiBearerAuth()
@Controller('organization/invitations')
export class InvitationsController {
  constructor(private readonly invitations: InvitationsService) {}

  @Post()
  @Header('Cache-Control', 'no-store')
  @RequirePermission('members:manage')
  @ZodSerializerDto(InvitationDto)
  @ApiOperation({
    summary: 'Invite someone by email',
    description:
      'Creates a single-use link, valid for INVITATION_TTL_DAYS, that adds the person with the given role. Inviting an address that already has a pending invitation replaces it (resend). The link is only ever sent by email, never returned here.',
  })
  @ApiCreatedResponse({ type: InvitationDto })
  @ApiConflictResponse({ description: 'already-a-member' })
  @ApiTooManyRequestsResponse({ description: 'invitation-limit: too many invitations this hour.' })
  create(@Auth() auth: AuthContext, @Body() body: CreateInvitationDto, @Meta() meta: RequestMeta) {
    return this.invitations.create(auth, body, meta);
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  @RequirePermission('members:manage')
  @ApiOperation({
    summary: 'List the organization invitations',
    description:
      'Newest first, with the status computed now: PENDING, ACCEPTED, REVOKED or EXPIRED.',
  })
  @ApiOkResponse({ type: InvitationDto, isArray: true })
  list(@Auth() auth: AuthContext) {
    return this.invitations.list(auth);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('members:manage')
  @ApiOperation({ summary: 'Revoke an invitation that has not been accepted' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ description: 'No such invitation in this organization.' })
  @ApiConflictResponse({ description: 'invitation-not-pending: already accepted or revoked.' })
  async revoke(
    @Auth() auth: AuthContext,
    @Param() params: InvitationParamsDto,
    @Meta() meta: RequestMeta,
  ): Promise<void> {
    await this.invitations.revoke(auth, params.id, meta);
  }
}
