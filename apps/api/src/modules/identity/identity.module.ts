import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AppConfig } from '../../config/app-config';
import { UsersModule } from '../users/users.module';
import { AccessTokenService, JWT_ALGORITHM, JWT_ISSUER } from './access-token.service';
import { AuthController } from './auth.controller';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { LockoutService } from './lockout.service';
import { MfaChallengeService } from './mfa/mfa-challenge.service';
import { MfaLoginController } from './mfa/mfa-login.controller';
import { MfaController } from './mfa/mfa.controller';
import { MfaService } from './mfa/mfa.service';
import { TotpService } from './mfa/totp.service';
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
  controllers: [
    AuthController,
    SessionsController,
    PasswordController,
    MfaController,
    MfaLoginController,
  ],
  providers: [
    AccessTokenService,
    AuthService,
    SessionService,
    SessionManagementService,
    LockoutService,
    TotpService,
    MfaChallengeService,
    MfaService,
    PasswordRecoveryService,
    AuthGuard,
  ],
  exports: [AuthGuard, AccessTokenService, SessionService, LockoutService],
})
export class IdentityModule {}
