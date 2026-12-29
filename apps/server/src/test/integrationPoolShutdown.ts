/** Status: Active. Закриття з’єднань тестового пулу перед зупинкою Postgres. */
import type { PoolClient } from "pg";

export function trackIntegrationPoolShutdown(pool: {
  end(): Promise<void>;
  on(event: "connect" | "remove", listener: (client: PoolClient) => void): void;
}): () => Promise<void> {
  const openClients = new Set<PoolClient>();
  let socketsClosed: (() => void) | undefined;

  pool.on("connect", (client: PoolClient) => {
    openClients.add(client);
  });
  pool.on("remove", (client: PoolClient) => {
    openClients.delete(client);
    if (openClients.size === 0) socketsClosed?.();
  });

  return async () => {
    await pool.end();
    // pg-pool може завершити end(), поки клієнти ще закривають сокети.
    if (openClients.size > 0) {
      await new Promise<void>((resolve) => {
        socketsClosed = resolve;
      });
    }
  };
}
