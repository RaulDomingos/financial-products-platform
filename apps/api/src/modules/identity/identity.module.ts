import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AppConfig } from '../../config/app-config';
import { UsersModule } from '../users/users.module';
import { AccessTokenService, JWT_ALGORITHM, JWT_ISSUER } from './access-token.service';
import { AuthController } from './auth.controller';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { LockoutService } from './lockout.service';
import { PasswordController } from './password.controller';
import { PasswordRecoveryService } from './password-recovery.service';
import { SessionManagementService } from './session-management.service';
import { SessionsController } from './sessions.controller';
import { SessionService } from './session.service';

@Module({
  imports: [
    UsersModule,
    JwtModule.registerAsync({
      inject: [AppConfig],
      useFactory: (config: AppConfig) => ({
        secret: config.env.JWT_ACCESS_SECRET,
        signOptions: { algorithm: JWT_ALGORITHM, issuer: JWT_ISSUER },
      }),
    }),
  ],
  controllers: [AuthController, SessionsController, PasswordController],
  providers: [
    AccessTokenService,
    AuthService,
    SessionService,
    SessionManagementService,
    LockoutService,
    PasswordRecoveryService,
    AuthGuard,
  ],
  exports: [AuthGuard, AccessTokenService, SessionService],
})
export class IdentityModule {}
