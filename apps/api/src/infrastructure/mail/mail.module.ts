import { Global, Module } from '@nestjs/common';
import { AppConfig } from '../../config/app-config';
import { LogMailer } from './log.mailer';
import { Mailer } from './mailer';
import { MemoryMailer } from './memory.mailer';
import { SmtpMailer } from './smtp.mailer';

@Global()
@Module({
  providers: [
    {
      provide: Mailer,
      inject: [AppConfig],
      useFactory: (config: AppConfig): Mailer => {
        const { MAIL_TRANSPORT, SMTP_URL, MAIL_FROM } = config.env;
        switch (MAIL_TRANSPORT) {
          case 'smtp':
            // SMTP_URL presence is guaranteed by the environment schema.
            return new SmtpMailer(SMTP_URL ?? '', MAIL_FROM);
          case 'memory':
            return new MemoryMailer();
          case 'log':
            return new LogMailer();
        }
      },
    },
  ],
  exports: [Mailer],
})
export class MailModule {}
