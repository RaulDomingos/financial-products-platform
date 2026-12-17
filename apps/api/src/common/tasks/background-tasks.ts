import { Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';

/**
 * Runs work after the HTTP response has been sent, without letting a failure
 * escape. It exists so endpoints whose response must not depend on slow or
 * variable work (sending email) cannot leak that variation: "forgot password"
 * would otherwise answer faster for unknown emails than for real accounts.
 *
 * This is an interim, in-process mechanism. Milestone 4 moves notifications to
 * a durable BullMQ queue; callers will not need to change. Until then
 * `drain()` is awaited on shutdown so in-flight work is not cut off, and tests
 * await it to observe the side effects deterministically.
 */
@Injectable()
export class BackgroundTasks implements OnApplicationShutdown {
  private readonly logger = new Logger(BackgroundTasks.name);
  private readonly pending = new Set<Promise<void>>();

  run(name: string, task: () => Promise<void>): void {
    const promise = (async () => {
      try {
        await task();
      } catch (error) {
        this.logger.error({ err: error, task: name }, 'Background task failed');
      }
    })();
    this.pending.add(promise);
    void promise.finally(() => this.pending.delete(promise));
  }

  /** Resolves once every task started so far, and any it starts, has settled. */
  async drain(): Promise<void> {
    while (this.pending.size > 0) {
      await Promise.allSettled([...this.pending]);
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.drain();
  }
}
