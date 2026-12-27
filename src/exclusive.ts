let queue: Promise<unknown> = Promise.resolve();

/**
 * Runs money-relevant writes (sales, payouts) one after another. The app is a single instance, so one queue for the
 * whole process is enough.
 */
export function exclusive<T>(work: () => Promise<T>): Promise<T> {
  const next = queue.then(work, work);
  queue = next.catch(() => undefined);
  return next;
}
