export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/**
 * Outbound email port. Business code depends on this abstraction; the
 * transport (console, in-memory outbox, SMTP) is chosen by configuration.
 */
export abstract class Mailer {
  abstract send(message: MailMessage): Promise<void>;
}
