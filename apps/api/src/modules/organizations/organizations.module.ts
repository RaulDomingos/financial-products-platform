import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { InvitationsController } from './invitations.controller';
import { InvitationsService } from './invitations.service';
import { OrganizationsController } from './organizations.controller';
import { PublicInvitationsController } from './public-invitations.controller';
import { OrganizationsService } from './organizations.service';

@Module({
  imports: [IdentityModule],
  controllers: [OrganizationsController, InvitationsController, PublicInvitationsController],
  providers: [OrganizationsService, InvitationsService],
})
export class OrganizationsModule {}
