import {
  accessTokenResponseSchema,
  idSchema,
  loginRequestSchema,
  registerRequestSchema,
  sessionSummarySchema,
  switchOrganizationRequestSchema,
} from '@fpp/contracts';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

export class RegisterDto extends createZodDto(registerRequestSchema) {}
export class LoginDto extends createZodDto(loginRequestSchema) {}
export class AccessTokenResponseDto extends createZodDto(accessTokenResponseSchema) {}
export class SessionSummaryDto extends createZodDto(sessionSummarySchema) {}
export class SwitchOrganizationDto extends createZodDto(switchOrganizationRequestSchema) {}
export class SessionParamsDto extends createZodDto(z.object({ id: idSchema })) {}
