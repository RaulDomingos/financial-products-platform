import { createTransport, type Transporter } from 'nodemailer';
import type { MailMessage } from './mailer';
import { Mailer } from './mailer';

/** Production transport (Amazon SES SMTP interface, Mailpit locally). */
export class SmtpMailer extends Mailer {
  private readonly transporter: Transporter;

  constructor(
    smtpUrl: string,
    private readonly from: string,
  ) {
    super();
    this.transporter = createTransport(smtpUrl);
  }

  async send(message: MailMessage): Promise<void> {
    await this.transporter.sendMail({
      from: this.from,
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html,
    });
  }
}
