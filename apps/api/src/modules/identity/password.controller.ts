import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { AnyAuthenticated } from '../../common/auth/route-policy';
import {
  ApiBearerAuth,
  ApiNoContentResponse,
  ApiOperation,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { Auth, type AuthContext } from '../../common/auth/auth-context';
import { Meta, type RequestMeta } from '../../common/http/request-meta';
import { StrictRateLimit } from '../../infrastructure/rate-limit/rate-limit.module';
import { ChangePasswordDto } from './identity.dto';
import { PasswordRecoveryService } from './password-recovery.service';

@ApiTags('auth')
@ApiBearerAuth()
@Controller('auth')
@AnyAuthenticated()
export class PasswordController {
  constructor(private readonly recovery: PasswordRecoveryService) {}

  @Post('change-password')
  @HttpCode(204)
  @StrictRateLimit()
  @ApiOperation({
    summary: 'Change your password',
    description:
      'Requires the current password; wrong attempts count toward the same lockout as login. Signs out every other device and keeps this one.',
  })
  @ApiNoContentResponse()
  @ApiUnprocessableEntityResponse({
    description:
      'invalid-current-password, or password-unchanged when the new one equals the current.',
  })
  async changePassword(
    @Auth() auth: AuthContext,
    @Body() body: ChangePasswordDto,
    @Meta() meta: RequestMeta,
  ): Promise<void> {
    await this.recovery.changePassword(auth, body, meta);
  }
}
