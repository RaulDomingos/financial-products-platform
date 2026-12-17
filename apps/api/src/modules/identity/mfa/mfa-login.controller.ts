import { Body, Controller, Header, HttpCode, Post, Res } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { ZodSerializerDto } from 'nestjs-zod';
import { Public } from '../../../common/auth/public.decorator';
import { Meta, type RequestMeta } from '../../../common/http/request-meta';
import { AppConfig } from '../../../config/app-config';
import { StrictRateLimit } from '../../../infrastructure/rate-limit/rate-limit.module';
import { AccessTokenResponseDto, MfaRecoveryLoginDto, MfaVerifyLoginDto } from '../identity.dto';
import { authenticatedResponse } from '../token-response';
import { MfaService } from './mfa.service';

/** Second step of login. Public: the caller proves the password step with the challenge token. */
@ApiTags('mfa')
@Controller('auth/mfa')
@Public()
@StrictRateLimit()
export class MfaLoginController {
  constructor(
    private readonly mfa: MfaService,
    private readonly config: AppConfig,
  ) {}

  @Post('verify')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ZodSerializerDto(AccessTokenResponseDto)
  @ApiOperation({
    summary: 'Complete a login with an authenticator code',
    description:
      'Takes the challenge token from the MFA_REQUIRED login response and a 6-digit code. Each code works once. Wrong codes count toward the account lockout.',
  })
  @ApiOkResponse({ type: AccessTokenResponseDto })
  @ApiUnauthorizedResponse({
    description: 'invalid-mfa-code, invalid-mfa-token or mfa-token-expired.',
  })
  @ApiTooManyRequestsResponse({ description: 'account-locked' })
  async verify(
    @Body() body: MfaVerifyLoginDto,
    @Meta() meta: RequestMeta,
    @Res({ passthrough: true }) response: Response,
  ) {
    const tokens = await this.mfa.verifyLogin(body.mfaToken, body.code, meta);
    return authenticatedResponse(response, this.config, tokens);
  }

  @Post('recovery')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ZodSerializerDto(AccessTokenResponseDto)
  @ApiOperation({
    summary: 'Complete a login with a recovery code',
    description:
      'For a lost authenticator. Each recovery code works exactly once; using one is audited.',
  })
  @ApiOkResponse({ type: AccessTokenResponseDto })
  @ApiUnauthorizedResponse({
    description: 'invalid-mfa-code, invalid-mfa-token or mfa-token-expired.',
  })
  @ApiTooManyRequestsResponse({ description: 'account-locked' })
  async recovery(
    @Body() body: MfaRecoveryLoginDto,
    @Meta() meta: RequestMeta,
    @Res({ passthrough: true }) response: Response,
  ) {
    const tokens = await this.mfa.recoveryLogin(body.mfaToken, body.recoveryCode, meta);
    return authenticatedResponse(response, this.config, tokens);
  }
}
