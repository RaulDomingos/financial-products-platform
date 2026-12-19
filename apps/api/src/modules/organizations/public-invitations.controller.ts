import { Body, Controller, Get, Header, HttpCode, Post, Query } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { ZodSerializerDto } from 'nestjs-zod';
import { Public } from '../../common/auth/public.decorator';
import { Meta, type RequestMeta } from '../../common/http/request-meta';
import { StrictRateLimit } from '../../infrastructure/rate-limit/rate-limit.module';
import { InvitationsService } from './invitations.service';
import {
  AcceptInvitationDto,
  InvitationPreviewDto,
  InvitationTokenQueryDto,
} from './organizations.dto';

/** The two endpoints the person holding the emailed link uses. Public, with the strict credential rate limit. */
@ApiTags('invitations')
@Controller('invitations')
@Public()
@StrictRateLimit()
export class PublicInvitationsController {
  constructor(private readonly invitations: InvitationsService) {}

  @Get('preview')
  @Header('Cache-Control', 'no-store')
  @ZodSerializerDto(InvitationPreviewDto)
  @ApiOperation({
    summary: 'See what an invitation offers before accepting it',
    description:
      'Shows the organization, the invited email, the role and whether an account already exists for that email. An unknown, used, revoked or expired link all answer the same 404.',
  })
  @ApiOkResponse({ type: InvitationPreviewDto })
  @ApiNotFoundResponse({ description: 'invalid-invitation' })
  preview(@Query() query: InvitationTokenQueryDto) {
    return this.invitations.preview(query.token);
  }

  @Post('accept')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Accept an invitation',
    description:
      "A new email creates its account (display name and a password of 12 to 128 characters). An email that already has an account must confirm its password, and wrong attempts count toward the same lockout as login. Does NOT sign anyone in: continue with the normal login, so an existing account's MFA is never bypassed.",
  })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ description: 'invalid-invitation' })
  @ApiUnauthorizedResponse({
    description: 'invalid-credentials: wrong password for the existing account.',
  })
  @ApiConflictResponse({
    description: 'already-a-member, or email-already-registered after a race.',
  })
  async accept(@Body() body: AcceptInvitationDto, @Meta() meta: RequestMeta): Promise<void> {
    await this.invitations.accept(body, meta);
  }
}
