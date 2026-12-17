import { Body, Controller, Header, HttpCode, Post, Req, Res } from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiExtraModels,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
  getSchemaPath,
} from '@nestjs/swagger';
import { type LoginResponse, loginResponseSchema } from '@fpp/contracts';
import type { Request, Response } from 'express';
import { ZodSerializerDto } from 'nestjs-zod';
import { Public } from '../../common/auth/public.decorator';
import { Problems } from '../../common/http/problem.exception';
import { Meta, type RequestMeta } from '../../common/http/request-meta';
import { AppConfig } from '../../config/app-config';
import { StrictRateLimit } from '../../infrastructure/rate-limit/rate-limit.module';
import { AuthService } from './auth.service';
import {
  AccessTokenResponseDto,
  ForgotPasswordDto,
  LoginDto,
  MfaChallengeResponseDto,
  RegisterDto,
  ResetPasswordDto,
} from './identity.dto';
import { PasswordRecoveryService } from './password-recovery.service';
import { clearRefreshCookie, REFRESH_COOKIE } from './refresh-cookie';
import { SessionService } from './session.service';
import { authenticatedResponse } from './token-response';

@ApiTags('auth')
@Controller('auth')
@Public()
@StrictRateLimit()
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly sessions: SessionService,
    private readonly recovery: PasswordRecoveryService,
    private readonly config: AppConfig,
  ) {}

  @Post('register')
  @Header('Cache-Control', 'no-store')
  @ZodSerializerDto(AccessTokenResponseDto)
  @ApiOperation({
    summary: 'Create an account and its organization',
    description:
      'Creates the user, a new organization with the user as its administrator, and the first session, atomically.',
  })
  @ApiCreatedResponse({ type: AccessTokenResponseDto })
  @ApiConflictResponse({ description: 'An account with this email already exists.' })
  async register(
    @Body() body: RegisterDto,
    @Meta() meta: RequestMeta,
    @Res({ passthrough: true }) response: Response,
  ) {
    return authenticatedResponse(response, this.config, await this.auth.register(body, meta));
  }

  @Post('login')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Sign in with email and password',
    description:
      'Returns an access token and sets the refresh cookie. When the account has MFA enabled it returns an MFA_REQUIRED challenge instead and opens no session: complete it with /auth/mfa/verify or /auth/mfa/recovery.',
  })
  @ApiExtraModels(AccessTokenResponseDto, MfaChallengeResponseDto)
  @ApiOkResponse({
    schema: {
      oneOf: [
        { $ref: getSchemaPath(AccessTokenResponseDto) },
        { $ref: getSchemaPath(MfaChallengeResponseDto) },
      ],
    },
  })
  @ApiUnauthorizedResponse({ description: 'The email or password is incorrect.' })
  async login(
    @Body() body: LoginDto,
    @Meta() meta: RequestMeta,
    @Res({ passthrough: true }) response: Response,
  ): Promise<LoginResponse> {
    const result = await this.auth.login(body, meta);
    // A union cannot be a Zod DTO class, so the response is validated explicitly.
    return loginResponseSchema.parse(
      result.kind === 'mfa_required'
        ? { status: 'MFA_REQUIRED', ...result.challenge }
        : authenticatedResponse(response, this.config, result.tokens),
    );
  }

  @Post('refresh')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ZodSerializerDto(AccessTokenResponseDto)
  @ApiOperation({
    summary: 'Rotate the refresh token and get a new access token',
    description:
      'Reads the HttpOnly refresh cookie. Each refresh token works once; presenting a used one again revokes the session.',
  })
  @ApiOkResponse({ type: AccessTokenResponseDto })
  @ApiUnauthorizedResponse({ description: 'The refresh token is missing, invalid or expired.' })
  async refresh(
    @Req() request: Request,
    @Meta() meta: RequestMeta,
    @Res({ passthrough: true }) response: Response,
  ) {
    const cookie = (request.cookies as Record<string, unknown> | undefined)?.[REFRESH_COOKIE];
    if (typeof cookie !== 'string' || cookie.length === 0) {
      throw Problems.unauthorized('The refresh token is missing.', 'invalid-refresh-token');
    }
    const rotated = await this.sessions.rotate(cookie, meta);
    return authenticatedResponse(
      response,
      this.config,
      this.auth.toTokens(rotated.userId, rotated),
    );
  }

  @Post('logout')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Sign out of the current session',
    description:
      'Identifies the session by its refresh cookie, so it works even after the access token expired. Idempotent.',
  })
  @ApiNoContentResponse()
  async logout(
    @Req() request: Request,
    @Meta() meta: RequestMeta,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    const cookie = (request.cookies as Record<string, unknown> | undefined)?.[REFRESH_COOKIE];
    if (typeof cookie === 'string' && cookie.length > 0) {
      await this.sessions.revokeByRefreshToken(cookie, meta);
    }
    clearRefreshCookie(response, this.config);
  }

  @Post('forgot-password')
  @HttpCode(202)
  @ApiOperation({
    summary: 'Request a password reset email',
    description:
      'Always answers 202 with the same empty body, whether or not the email belongs to an account, and does its work after responding, so neither the response nor its timing reveals which accounts exist. At most 3 emails per account per hour.',
  })
  @ApiAcceptedResponse({
    description: 'If the account exists, an email with a 30-minute single-use link is on its way.',
  })
  forgotPassword(@Body() body: ForgotPasswordDto, @Meta() meta: RequestMeta): void {
    this.recovery.requestReset(body.email, meta);
  }

  @Post('reset-password')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Set a new password with an emailed link',
    description:
      'The link works once. Signs out every device and does NOT sign the caller in: they must log in with the new password.',
  })
  @ApiNoContentResponse()
  @ApiBadRequestResponse({
    description:
      'invalid-reset-token: the link is unknown, used or expired (all indistinguishable).',
  })
  async resetPassword(
    @Body() body: ResetPasswordDto,
    @Meta() meta: RequestMeta,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.recovery.resetPassword(body, meta);
    clearRefreshCookie(response, this.config);
  }
}
