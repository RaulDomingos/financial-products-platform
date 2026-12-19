import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { ZodSerializerInterceptor, ZodValidationPipe } from 'nestjs-zod';
import { CryptoModule } from './common/crypto/crypto.module';
import { BackgroundTasksModule } from './common/tasks/background-tasks.module';
import { ClockModule } from './common/time/clock.module';
import { PermissionsGuard } from './common/auth/permissions.guard';
import { ProblemDetailsFilter } from './common/http/problem-details.filter';
import { ConfigModule } from './config/config.module';
import { DatabaseModule } from './infrastructure/database/database.module';
import { LoggingModule } from './infrastructure/logging/logging.module';
import { ClientThrottlerGuard } from './infrastructure/rate-limit/client-throttler.guard';
import { RateLimitModule } from './infrastructure/rate-limit/rate-limit.module';
import { MailModule } from './infrastructure/mail/mail.module';
import { AdminModule } from './modules/admin/admin.module';
import { AuditModule } from './modules/audit/audit.module';
import { HealthModule } from './modules/health/health.module';
import { OrganizationsModule } from './modules/organizations/organizations.module';
import { AuthGuard } from './modules/identity/auth.guard';
import { IdentityModule } from './modules/identity/identity.module';
import { UsersModule } from './modules/users/users.module';

@Module({
  imports: [
    ConfigModule,
    LoggingModule,
    DatabaseModule,
    ClockModule,
    BackgroundTasksModule,
    CryptoModule,
    MailModule,
    AuditModule,
    RateLimitModule,
    IdentityModule,
    UsersModule,
    OrganizationsModule,
    AdminModule,
    HealthModule,
  ],
  providers: [
    // Guard order matters: throttle first (cheap, no I/O), then authenticate.
    { provide: APP_GUARD, useClass: ClientThrottlerGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
    // Authorization needs the caller authenticated first, so it is registered after AuthGuard.
    { provide: APP_GUARD, useClass: PermissionsGuard },
    { provide: APP_PIPE, useClass: ZodValidationPipe },
    { provide: APP_INTERCEPTOR, useClass: ZodSerializerInterceptor },
    { provide: APP_FILTER, useClass: ProblemDetailsFilter },
  ],
})
export class AppModule {}
