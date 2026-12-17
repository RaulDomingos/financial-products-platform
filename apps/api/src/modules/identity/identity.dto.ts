import {
  accessTokenResponseSchema,
  loginRequestSchema,
  registerRequestSchema,
} from '@fpp/contracts';
import { createZodDto } from 'nestjs-zod';

export class RegisterDto extends createZodDto(registerRequestSchema) {}
export class LoginDto extends createZodDto(loginRequestSchema) {}
export class AccessTokenResponseDto extends createZodDto(accessTokenResponseSchema) {}
