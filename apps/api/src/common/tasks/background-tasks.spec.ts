import { describe, expect, it, vi } from 'vitest';
import { BackgroundTasks } from './background-tasks';

const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

describe('BackgroundTasks', () => {
  it('returns immediately and finishes the work later', async () => {
    const tasks = new BackgroundTasks();
    const gate = deferred();
    const finished = vi.fn();

    tasks.run('slow', async () => {
      await gate.promise;
      finished();
    });

    expect(finished).not.toHaveBeenCalled();
    gate.resolve();
    await tasks.drain();
    expect(finished).toHaveBeenCalledOnce();
  });

  it('contains failures: a throwing task neither rejects drain nor stops other tasks', async () => {
    const tasks = new BackgroundTasks();
    const survivor = vi.fn();

    tasks.run('boom', () => Promise.reject(new Error('smtp down')));
    tasks.run('fine', () => {
      survivor();
      return Promise.resolve();
    });

    await expect(tasks.drain()).resolves.toBeUndefined();
    expect(survivor).toHaveBeenCalledOnce();
  });

  it('also waits for a slower task that a running task starts', async () => {
    const tasks = new BackgroundTasks();
    const finished: string[] = [];

    tasks.run('parent', async () => {
      await Promise.resolve();
      tasks.run('child', async () => {
        await new Promise((done) => setTimeout(done, 20));
        finished.push('child');
      });
      finished.push('parent');
    });

    await tasks.drain();
    // The parent ends long before the child; drain must not return until the child is done too.
    expect(finished).toEqual(['parent', 'child']);
  });

  it('drains on shutdown so in-flight work is not cut off', async () => {
    const tasks = new BackgroundTasks();
    const gate = deferred();
    const finished = vi.fn();
    tasks.run('inflight', async () => {
      await gate.promise;
      finished();
    });

    const shutdown = tasks.onApplicationShutdown();
    gate.resolve();
    await shutdown;
    expect(finished).toHaveBeenCalledOnce();
  });

  it('drain resolves at once when nothing is pending', async () => {
    await expect(new BackgroundTasks().drain()).resolves.toBeUndefined();
  });
});
