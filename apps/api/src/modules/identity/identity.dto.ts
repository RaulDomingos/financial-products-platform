import {
  accessTokenResponseSchema,
  changePasswordRequestSchema,
  forgotPasswordRequestSchema,
  idSchema,
  loginRequestSchema,
  meResponseSchema,
  mfaChallengeResponseSchema,
  mfaCodeRequestSchema,
  mfaReauthRequestSchema,
  mfaRecoveryLoginRequestSchema,
  mfaSetupRequestSchema,
  mfaSetupResponseSchema,
  recoveryCodesResponseSchema,
  registerRequestSchema,
  resetPasswordRequestSchema,
  sessionSummarySchema,
  switchOrganizationRequestSchema,
  verifyMfaLoginRequestSchema,
} from '@fpp/contracts';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

export class RegisterDto extends createZodDto(registerRequestSchema) {}
export class LoginDto extends createZodDto(loginRequestSchema) {}
export class AccessTokenResponseDto extends createZodDto(accessTokenResponseSchema) {}
export class SessionSummaryDto extends createZodDto(sessionSummarySchema) {}
export class SwitchOrganizationDto extends createZodDto(switchOrganizationRequestSchema) {}
/** The refreshed /me payload that switching organization returns. */
export class SwitchOrganizationResponseDto extends createZodDto(meResponseSchema) {}
export class SessionParamsDto extends createZodDto(z.object({ id: idSchema })) {}
export class ForgotPasswordDto extends createZodDto(forgotPasswordRequestSchema) {}
export class ResetPasswordDto extends createZodDto(resetPasswordRequestSchema) {}
export class ChangePasswordDto extends createZodDto(changePasswordRequestSchema) {}
export class MfaChallengeResponseDto extends createZodDto(mfaChallengeResponseSchema) {}
export class MfaSetupDto extends createZodDto(mfaSetupRequestSchema) {}
export class MfaSetupResponseDto extends createZodDto(mfaSetupResponseSchema) {}
export class MfaCodeDto extends createZodDto(mfaCodeRequestSchema) {}
export class MfaReauthDto extends createZodDto(mfaReauthRequestSchema) {}
export class MfaVerifyLoginDto extends createZodDto(verifyMfaLoginRequestSchema) {}
export class MfaRecoveryLoginDto extends createZodDto(mfaRecoveryLoginRequestSchema) {}
export class RecoveryCodesResponseDto extends createZodDto(recoveryCodesResponseSchema) {}
