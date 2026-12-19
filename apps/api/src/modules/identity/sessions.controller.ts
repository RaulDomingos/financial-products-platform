import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post, Res } from '@nestjs/common';
import { AnyAuthenticated } from '../../common/auth/route-policy';
import {
  ApiBearerAuth,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { Auth, type AuthContext } from '../../common/auth/auth-context';
import { Meta, type RequestMeta } from '../../common/http/request-meta';
import { AppConfig } from '../../config/app-config';
import { UsersService } from '../users/users.service';
import {
  SessionParamsDto,
  SessionSummaryDto,
  SwitchOrganizationDto,
  SwitchOrganizationResponseDto,
} from './identity.dto';
import { clearRefreshCookie } from './refresh-cookie';
import { SessionManagementService } from './session-management.service';

@ApiTags('auth')
@ApiBearerAuth()
@Controller('auth')
@AnyAuthenticated()
export class SessionsController {
  constructor(
    private readonly management: SessionManagementService,
    private readonly users: UsersService,
    private readonly config: AppConfig,
  ) {}

  @Get('sessions')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'List the devices signed in to your account',
    description:
      'Active sessions only, most recently used first. The one making this request is marked `current`.',
  })
  @ApiOkResponse({ type: SessionSummaryDto, isArray: true })
  listSessions(@Auth() auth: AuthContext) {
    return this.management.listActive(auth.userId, auth.sessionId);
  }

  @Delete('sessions/:id')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Sign out one of your devices',
    description:
      'Revokes the session immediately: its access token stops working on the next request and its refresh token is dead. Revoking the current session also clears the cookie.',
  })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ description: 'The session does not exist or is not yours.' })
  async revokeSession(
    @Auth() auth: AuthContext,
    @Param() params: SessionParamsDto,
    @Meta() meta: RequestMeta,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.management.revokeOwn(auth.userId, params.id, meta);
    if (params.id === auth.sessionId) clearRefreshCookie(response, this.config);
  }

  @Post('sessions/revoke-others')
  @HttpCode(204)
  @ApiOperation({ summary: 'Sign out every device except this one' })
  @ApiNoContentResponse()
  async revokeOtherSessions(@Auth() auth: AuthContext, @Meta() meta: RequestMeta): Promise<void> {
    await this.management.revokeOthers(auth.userId, auth.sessionId, meta);
  }

  @Post('switch-organization')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Change the organization this session acts on',
    description:
      'Only organizations you belong to. The access token stays valid and your other devices are unaffected. Returns the refreshed /me payload.',
  })
  @ApiOkResponse({ type: SwitchOrganizationResponseDto })
  @ApiNotFoundResponse({
    description: 'You are not a member of an active organization with this id.',
  })
  async switchOrganization(
    @Auth() auth: AuthContext,
    @Body() body: SwitchOrganizationDto,
    @Meta() meta: RequestMeta,
  ) {
    const organization = await this.management.switchOrganization(
      auth.userId,
      auth.sessionId,
      body.organizationId,
      meta,
    );
    return this.users.getMe({ ...auth, organization });
  }
}
