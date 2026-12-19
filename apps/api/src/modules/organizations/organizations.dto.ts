import {
  idSchema,
  memberSchema,
  organizationSchema,
  updateMemberRoleRequestSchema,
  updateOrganizationRequestSchema,
} from '@fpp/contracts';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

export class OrganizationDto extends createZodDto(organizationSchema) {}
export class UpdateOrganizationDto extends createZodDto(updateOrganizationRequestSchema) {}
export class MemberDto extends createZodDto(memberSchema) {}
export class UpdateMemberRoleDto extends createZodDto(updateMemberRoleRequestSchema) {}
export class MemberParamsDto extends createZodDto(z.object({ userId: idSchema })) {}
