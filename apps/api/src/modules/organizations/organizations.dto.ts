import {
  acceptInvitationRequestSchema,
  createInvitationRequestSchema,
  idSchema,
  invitationPreviewSchema,
  invitationSchema,
  invitationTokenQuerySchema,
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
export class CreateInvitationDto extends createZodDto(createInvitationRequestSchema) {}
export class InvitationDto extends createZodDto(invitationSchema) {}
export class InvitationParamsDto extends createZodDto(z.object({ id: idSchema })) {}
export class InvitationPreviewDto extends createZodDto(invitationPreviewSchema) {}
export class InvitationTokenQueryDto extends createZodDto(invitationTokenQuerySchema) {}
export class AcceptInvitationDto extends createZodDto(acceptInvitationRequestSchema) {}
