/**
 * Status: Active
 *
 * Експорт датасету фото страв віддає лише тих, хто зараз має обидві згоди
 * (priv-аудит, знахідка 3). Живий Postgres: `migrations/__tests__/189-*`.
 */
import { describe, expect, it, vi } from "vitest";
import { iterateSamples } from "./exportPhotoDataset.js";

describe("iterateSamples — фільтр згод", () => {
  it("джойнить user_preferences і вимагає ai_training_consent та health_data_consent", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    const out: unknown[] = [];
    for await (const row of iterateSamples({ query }, null)) out.push(row);
    expect(out).toHaveLength(0);

    const sql = String(query.mock.calls[0]?.[0]);
    expect(sql).toMatch(
      /JOIN\s+user_preferences\s+p\s+ON\s+p\.user_id\s*=\s*s\.user_id/,
    );
    expect(sql).toMatch(/p\.ai_training_consent\s*=\s*TRUE/);
    expect(sql).toMatch(/p\.health_data_consent\s*=\s*TRUE/);
  });
});
