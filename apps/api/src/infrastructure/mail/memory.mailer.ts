import type { MailMessage } from './mailer';
import { Mailer } from './mailer';

/** Test transport: records messages so tests can read links and assert delivery. */
export class MemoryMailer extends Mailer {
  readonly outbox: MailMessage[] = [];

  send(message: MailMessage): Promise<void> {
    this.outbox.push(message);
    return Promise.resolve();
  }

  to(recipient: string): MailMessage[] {
    return this.outbox.filter((message) => message.to === recipient);
  }

  lastTo(recipient: string): MailMessage | undefined {
    return this.to(recipient).at(-1);
  }

  clear(): void {
    this.outbox.length = 0;
  }
}
