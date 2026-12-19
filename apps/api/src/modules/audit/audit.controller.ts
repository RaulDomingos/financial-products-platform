import { Controller, Get, Header, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { auditLogPageSchema, auditLogQuerySchema } from '@fpp/contracts';
import { createZodDto, ZodSerializerDto } from 'nestjs-zod';
import { Auth, type AuthContext } from '../../common/auth/auth-context';
import { RequirePermission } from '../../common/auth/route-policy';
import { Problems } from '../../common/http/problem.exception';
import { AuditQueryService } from './audit-query.service';

class AuditLogQueryDto extends createZodDto(auditLogQuerySchema) {}
class AuditLogPageDto extends createZodDto(auditLogPageSchema) {}

@ApiTags('audit')
@ApiBearerAuth()
@Controller('organization/audit-logs')
export class AuditController {
  constructor(private readonly query: AuditQueryService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @RequirePermission('audit:read')
  @ZodSerializerDto(AuditLogPageDto)
  @ApiOperation({
    summary: "The organization's audit log",
    description:
      'Newest first, scoped to the active organization. Page with `cursor` (the `nextCursor` of the previous page) and filter with `actionPrefix`, e.g. `identity.` or `organizations.member.`.',
  })
  @ApiOkResponse({ type: AuditLogPageDto })
  list(@Auth() auth: AuthContext, @Query() query: AuditLogQueryDto) {
    if (!auth.organization) throw Problems.forbidden();
    return this.query.list(auth.organization.id, query);
  }
}
