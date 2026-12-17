import { Logger } from '@nestjs/common';
import type { MailMessage } from './mailer';
import { Mailer } from './mailer';

/** Development transport: prints the email, including links, to the console. */
export class LogMailer extends Mailer {
  private readonly logger = new Logger('Mail');

  send(message: MailMessage): Promise<void> {
    this.logger.log(`To: ${message.to} | Subject: ${message.subject}\n${message.text}`);
    return Promise.resolve();
  }
}
