import { Global, Module } from '@nestjs/common';
import { AppConfig } from '../../config/app-config';
import { PasswordHasher } from './password-hasher';
import { SecretBox } from './secret-box';

@Global()
@Module({
  providers: [
    PasswordHasher,
    {
      provide: SecretBox,
      inject: [AppConfig],
      useFactory: (config: AppConfig) => new SecretBox(config.env.MFA_ENCRYPTION_KEY),
    },
  ],
  exports: [PasswordHasher, SecretBox],
})
export class CryptoModule {}
