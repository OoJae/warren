// One command in flight, at most three waiting (docs/design-web.md §3.8 step 3).

export const MAX_WAITING = 3;

export class QueueFullError extends Error {
  override readonly name = "QueueFullError";
  constructor() {
    super("Slow down: the world is still answering.");
  }
}

export interface CommandQueue {
  /** Run job after those already queued. Rejects with QueueFullError when three are waiting. */
  push<T>(job: () => Promise<T>): Promise<T>;
  readonly waiting: number;
  readonly busy: boolean;
  subscribe(cb: () => void): () => void;
}

export function createQueue(maxWaiting = MAX_WAITING): CommandQueue {
  const jobs: (() => Promise<void>)[] = [];
  const subs = new Set<() => void>();
  let busy = false;
  const notify = (): void => { subs.forEach((cb) => { cb(); }); };

  const pump = async (): Promise<void> => {
    if (busy) return;
    const next = jobs.shift();
    if (!next) return;
    busy = true;
    notify();
    try {
      await next();
    } finally {
      busy = false;
      notify();
      void pump();
    }
  };

  return {
    push<T>(job: () => Promise<T>): Promise<T> {
      if (jobs.length >= maxWaiting && busy) return Promise.reject(new QueueFullError());
      return new Promise<T>((resolve, reject) => {
        jobs.push(async () => {
          try {
            resolve(await job());
          } catch (e) {
            reject(e instanceof Error ? e : new Error(String(e)));
          }
        });
        notify();
        void pump();
      });
    },
    get waiting() { return jobs.length; },
    get busy() { return busy; },
    subscribe(cb) {
      subs.add(cb);
      return () => { subs.delete(cb); };
    },
  };
}
