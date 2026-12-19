import {
  adminOrganizationSchema,
  adminOrganizationsPageSchema,
  adminOrganizationsQuerySchema,
  adminResetMfaRequestSchema,
  idSchema,
  updateOrganizationStatusRequestSchema,
} from '@fpp/contracts';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

export class AdminOrganizationDto extends createZodDto(adminOrganizationSchema) {}
export class AdminOrganizationsQueryDto extends createZodDto(adminOrganizationsQuerySchema) {}
export class AdminOrganizationsPageDto extends createZodDto(adminOrganizationsPageSchema) {}
export class UpdateOrganizationStatusDto extends createZodDto(
  updateOrganizationStatusRequestSchema,
) {}
export class AdminResetMfaDto extends createZodDto(adminResetMfaRequestSchema) {}
export class OrganizationIdParamsDto extends createZodDto(z.object({ id: idSchema })) {}
export class UserIdParamsDto extends createZodDto(z.object({ id: idSchema })) {}
