// Status: Active
export function startSyncRuntime<T extends { start(): void; stop(): void }>(
  runtime: T,
): T {
  try {
    runtime.start();
  } catch (startError) {
    try {
      runtime.stop();
    } catch (stopError) {
      throw new AggregateError(
        [startError, stopError],
        "Sync runtime failed to start and stop",
      );
    }
    throw startError;
  }
  return runtime;
}
