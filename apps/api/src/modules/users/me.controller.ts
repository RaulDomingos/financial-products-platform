import { Controller, Get } from '@nestjs/common';
import { AnyAuthenticated } from '../../common/auth/route-policy';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { meResponseSchema } from '@fpp/contracts';
import { createZodDto, ZodSerializerDto } from 'nestjs-zod';
import { Auth, type AuthContext } from '../../common/auth/auth-context';
import { UsersService } from './users.service';

class MeResponseDto extends createZodDto(meResponseSchema) {}

@ApiTags('users')
@ApiBearerAuth()
@Controller('me')
@AnyAuthenticated()
export class MeController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @ZodSerializerDto(MeResponseDto)
  @ApiOperation({
    summary: 'The signed-in user, active organization and effective permissions',
    description: 'Enough to render the application shell in one request.',
  })
  @ApiOkResponse({ type: MeResponseDto })
  me(@Auth() auth: AuthContext) {
    return this.users.getMe(auth);
  }
}
