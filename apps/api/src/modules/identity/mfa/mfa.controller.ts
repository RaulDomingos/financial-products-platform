import { Body, Controller, Header, HttpCode, Post } from '@nestjs/common';
import { AnyAuthenticated } from '../../../common/auth/route-policy';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { ZodSerializerDto } from 'nestjs-zod';
import { Auth, type AuthContext } from '../../../common/auth/auth-context';
import { Meta, type RequestMeta } from '../../../common/http/request-meta';
import { StrictRateLimit } from '../../../infrastructure/rate-limit/rate-limit.module';
import {
  MfaCodeDto,
  MfaReauthDto,
  MfaSetupDto,
  MfaSetupResponseDto,
  RecoveryCodesResponseDto,
} from '../identity.dto';
import { MfaService } from './mfa.service';

/** Enrollment and management of the second factor. Authenticated, and re-authenticated per action. */
@ApiTags('mfa')
@ApiBearerAuth()
@Controller('auth/mfa')
@StrictRateLimit()
@AnyAuthenticated()
export class MfaController {
  constructor(private readonly mfa: MfaService) {}

  @Post('setup')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ZodSerializerDto(MfaSetupResponseDto)
  @ApiOperation({
    summary: 'Start enrolling an authenticator app',
    description:
      'Requires the current password. Returns the secret and an otpauth:// URL to render as a QR code. The secret stays pending, and MFA stays off, until /auth/mfa/enable confirms a code. Calling it again replaces the pending secret.',
  })
  @ApiOkResponse({ type: MfaSetupResponseDto })
  @ApiConflictResponse({ description: 'mfa-already-enabled' })
  @ApiUnprocessableEntityResponse({ description: 'invalid-current-password' })
  setup(@Auth() auth: AuthContext, @Body() body: MfaSetupDto, @Meta() meta: RequestMeta) {
    return this.mfa.setup(auth, body.currentPassword, meta);
  }

  @Post('enable')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ZodSerializerDto(RecoveryCodesResponseDto)
  @ApiOperation({
    summary: 'Confirm enrollment and turn MFA on',
    description:
      'Takes a code from the authenticator. Returns ten single-use recovery codes, shown only this once, and signs out every other device.',
  })
  @ApiOkResponse({ type: RecoveryCodesResponseDto })
  @ApiConflictResponse({
    description: 'mfa-already-enabled, or mfa-setup-required when no setup is pending.',
  })
  @ApiUnprocessableEntityResponse({ description: 'invalid-mfa-code' })
  enable(@Auth() auth: AuthContext, @Body() body: MfaCodeDto, @Meta() meta: RequestMeta) {
    return this.mfa.enable(auth, body.code, meta);
  }

  @Post('disable')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Turn MFA off',
    description:
      'Requires the current password AND a current authenticator code. Deletes the secret and recovery codes and signs out every other device.',
  })
  @ApiNoContentResponse()
  @ApiConflictResponse({ description: 'mfa-not-enabled' })
  @ApiUnprocessableEntityResponse({ description: 'invalid-current-password or invalid-mfa-code' })
  async disable(
    @Auth() auth: AuthContext,
    @Body() body: MfaReauthDto,
    @Meta() meta: RequestMeta,
  ): Promise<void> {
    await this.mfa.disable(auth, body, meta);
  }

  @Post('recovery-codes')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ZodSerializerDto(RecoveryCodesResponseDto)
  @ApiOperation({
    summary: 'Replace the recovery codes',
    description:
      'Requires the current password AND a current authenticator code. The previous ten codes stop working immediately.',
  })
  @ApiOkResponse({ type: RecoveryCodesResponseDto })
  @ApiConflictResponse({ description: 'mfa-not-enabled' })
  @ApiUnprocessableEntityResponse({ description: 'invalid-current-password or invalid-mfa-code' })
  regenerateRecoveryCodes(
    @Auth() auth: AuthContext,
    @Body() body: MfaReauthDto,
    @Meta() meta: RequestMeta,
  ) {
    return this.mfa.regenerateRecoveryCodes(auth, body, meta);
  }
}
