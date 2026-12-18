/**
 * Shared SIGINT/SIGTERM handling for long-running CLI commands.
 * Runs the provided cleanup once, then exits with the conventional code for
 * the signal (130 for SIGINT, 143 for SIGTERM). Cleanup is bounded by a
 * timeout, and a second signal while cleanup is running exits immediately,
 * so a hung teardown can never trap the user in a dying process.
 */

export type ShutdownSignal = 'SIGINT' | 'SIGTERM';

const EXIT_CODES: Record<ShutdownSignal, number> = { SIGINT: 130, SIGTERM: 143 };
const DEFAULT_TIMEOUT_MS = 5_000;

/** The subset of `process` the helper needs; injectable for tests. */
export interface ShutdownProcess {
  on(event: ShutdownSignal, listener: () => void): unknown;
  removeListener(event: ShutdownSignal, listener: () => void): unknown;
  exit(code: number): void;
}

export interface GracefulShutdownOptions {
  timeoutMs?: number;
  proc?: ShutdownProcess;
}

/**
 * Registers the signal handlers and returns a disposer that removes them
 * (for commands that finish normally and keep the process alive afterwards).
 */
export function registerGracefulShutdown(
  cleanup: (signal: ShutdownSignal) => void | Promise<void>,
  options: GracefulShutdownOptions = {}
): () => void {
  const proc: ShutdownProcess = options.proc ?? process;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  let shuttingDown = false;

  const onSignal = (signal: ShutdownSignal): void => {
    if (shuttingDown) {
      // Second signal: the user wants out now, skip the rest of cleanup.
      proc.exit(EXIT_CODES[signal]);
      return;
    }
    shuttingDown = true;

    const exit = (): void => proc.exit(EXIT_CODES[signal]);
    const timer = setTimeout(exit, timeoutMs);
    timer.unref?.();

    Promise.resolve()
      .then(() => cleanup(signal))
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`Shutdown cleanup failed: ${message}`);
      })
      .finally(() => {
        clearTimeout(timer);
        exit();
      });
  };

  const onSigint = (): void => onSignal('SIGINT');
  const onSigterm = (): void => onSignal('SIGTERM');
  proc.on('SIGINT', onSigint);
  proc.on('SIGTERM', onSigterm);

  return () => {
    proc.removeListener('SIGINT', onSigint);
    proc.removeListener('SIGTERM', onSigterm);
  };
}
