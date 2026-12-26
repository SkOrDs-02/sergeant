import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  __resetActiveSqliteVfsForTests,
  noteActiveSqliteVfs,
} from "../db/storageBackendState";
import { installMemoryLocalStorage } from "./__tests__/memoryLocalStorage";
import {
  ackDualWrite,
  DUAL_WRITE_JOURNAL_KEY,
  DUAL_WRITE_QUARANTINE_KEY,
  isDualWriteOutcomeClean,
  journalDualWrite,
  MAX_DUAL_WRITE_FAILED_ATTEMPTS,
  pendingDualWrites,
  recordDualWriteFailure,
  removeDualWriteEntry,
  settleDualWriteEntry,
} from "./dualWriteJournal";

describe("ackDualWrite", () => {
  beforeEach(() => {
    installMemoryLocalStorage();
    __resetActiveSqliteVfsForTests();
  });
  afterEach(() => __resetActiveSqliteVfsForTests());

  it("не повторює id після перезавантаження з незмінним годинником", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(1797796805000);
    try {
      vi.resetModules();
      const first = await import("./dualWriteJournal");
      const id = first.journalDualWrite("fizruk", "u1", { n: 1 });
      vi.resetModules();
      const second = await import("./dualWriteJournal");
      expect(second.journalDualWrite("fizruk", "u1", { n: 2 })).not.toBe(id);
    } finally {
      now.mockRestore();
    }
  });

  it("створює окремі записи без crypto.randomUUID", () => {
    const getRandomValues = crypto.getRandomValues.bind(crypto);
    vi.stubGlobal("crypto", { getRandomValues });
    try {
      const first = journalDualWrite("nutrition", "u1", { n: 1 });
      const second = journalDualWrite("nutrition", "u1", { n: 2 });
      expect(first).not.toBe(second);
      expect(pendingDualWrites("nutrition", "u1")).toHaveLength(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("розрізняє старі дублікати до відбору за модулем і користувачем", () => {
    noteActiveSqliteVfs("opfs-sahpool");
    const entry = {
      id: "same-0",
      module: "fizruk",
      userId: "u1",
      payload: { n: 1 },
    };
    localStorage.setItem(
      DUAL_WRITE_JOURNAL_KEY,
      JSON.stringify([
        entry,
        { ...entry, payload: { n: 2 } },
        { ...entry, userId: "u2" },
        { ...entry, module: "routine" },
      ]),
    );
    const pending = () => [
      ...pendingDualWrites("fizruk", "u1"),
      ...pendingDualWrites("fizruk", "u2"),
      ...pendingDualWrites("routine", "u1"),
    ];
    const rows = pending();
    expect(new Set(rows.map((r) => r.id)).size).toBe(4);
    expect(pending()).toEqual(rows);
    ackDualWrite(rows[0]!.id);
    expect(pending()).toEqual(rows.slice(1));
    ackDualWrite(rows[2]!.id);
    expect(pending()).toEqual([rows[1], rows[3]]);
  });
  it("знімає запис, коли база персистентна", () => {
    noteActiveSqliteVfs("opfs-sahpool");
    const id = journalDualWrite("nutrition", "u1", { n: 1 });
    ackDualWrite(id);
    expect(pendingDualWrites("nutrition", "u1")).toEqual([]);
  });

  it("лишає запис у журналі, коли база відкрита в памʼяті", () => {
    noteActiveSqliteVfs("memory");
    const id = journalDualWrite("routine", "u1", { n: 1 });
    ackDualWrite(id);
    expect(pendingDualWrites("routine", "u1")).toHaveLength(1);
  });

  it("позначає запис, застосований у памʼяті, щоб реплей не трактував його як повну заміну (data-10)", () => {
    noteActiveSqliteVfs("memory");
    const id = journalDualWrite("nutrition", "u1", { n: 1 });
    expect(pendingDualWrites("nutrition", "u1")[0]?.appliedInMemory).toBe(
      undefined,
    );
    ackDualWrite(id);
    expect(pendingDualWrites("nutrition", "u1")[0]?.appliedInMemory).toBe(true);
  });

  it("запис, застосований на персистентній базі, прапора не отримує", () => {
    noteActiveSqliteVfs("opfs-sahpool");
    const id = journalDualWrite("nutrition", "u1", { n: 1 });
    ackDualWrite(id);
    expect(pendingDualWrites("nutrition", "u1")).toEqual([]);
  });
});

describe("removeDualWriteEntry: фізичне зняття запису-патча (Д4)", () => {
  beforeEach(() => {
    installMemoryLocalStorage();
    __resetActiveSqliteVfsForTests();
  });
  afterEach(() => __resetActiveSqliteVfsForTests());

  it("знімає запис і в базі :memory:, де ack лише ставить прапор", () => {
    noteActiveSqliteVfs("memory");
    const id = journalDualWrite("routine", "u1", { patch: true });
    expect(
      removeDualWriteEntry<{ patch?: boolean }>(id, (p) => !!p.patch),
    ).toBe(true);
    expect(pendingDualWrites("routine", "u1")).toEqual([]);
  });

  it("не знімає опи: предикат payload-а мусить явно дозволити", () => {
    noteActiveSqliteVfs("memory");
    const op = journalDualWrite("routine", "u1", { ops: [1] });
    const other = journalDualWrite("finyk", "u1", { ops: [2] });
    expect(
      removeDualWriteEntry<{ patch?: boolean }>(op, (p) => !!p.patch),
    ).toBe(false);
    expect(pendingDualWrites("routine", "u1")).toHaveLength(1);
    expect(pendingDualWrites("finyk", "u1")).toHaveLength(1);
    expect(removeDualWriteEntry("немає-такого", () => true)).toBe(false);
    expect(other).toBeTruthy();
  });
});

describe("settleDualWriteEntry (data-05)", () => {
  beforeEach(() => {
    installMemoryLocalStorage();
    __resetActiveSqliteVfsForTests();
    noteActiveSqliteVfs("opfs-sahpool");
  });
  afterEach(() => __resetActiveSqliteVfsForTests());

  const settled = () => Promise.resolve(true);
  const flush = () => new Promise((r) => setTimeout(r, 0));

  it("знімає запис, коли applied і errored === 0", async () => {
    const id = journalDualWrite("finyk", "u1", { n: 1 });
    settleDualWriteEntry(
      "finyk",
      id,
      { status: "applied", result: { errored: 0 } },
      settled,
    );
    await flush();
    expect(pendingDualWrites("finyk", "u1")).toEqual([]);
  });

  it("НЕ знімає запис, коли applied, але errored > 0, і рахує спробу", async () => {
    const id = journalDualWrite("finyk", "u1", { n: 1 });
    const outboxSettled = vi.fn(settled);
    settleDualWriteEntry(
      "finyk",
      id,
      { status: "applied", result: { errored: 2 } },
      outboxSettled,
    );
    await flush();
    expect(outboxSettled).not.toHaveBeenCalled();
    const [entry] = pendingDualWrites("finyk", "u1");
    expect(entry?.attempts).toBe(1);
  });

  it("лишає запис без лічильника, коли skipped (SQLite недоступна)", async () => {
    const id = journalDualWrite("finyk", "u1", { n: 1 });
    settleDualWriteEntry("finyk", id, { status: "skipped" }, settled);
    await flush();
    const [entry] = pendingDualWrites("finyk", "u1");
    expect(entry?.attempts).toBeUndefined();
  });

  it("isDualWriteOutcomeClean: applied без result вважається чистим", () => {
    expect(isDualWriteOutcomeClean({ status: "applied" })).toBe(true);
    expect(
      isDualWriteOutcomeClean({ status: "applied", result: { errored: 1 } }),
    ).toBe(false);
    expect(isDualWriteOutcomeClean({ status: "skipped" })).toBe(false);
  });
});

describe("recordDualWriteFailure: карантин отруйних записів (data-05)", () => {
  beforeEach(() => installMemoryLocalStorage());

  it("карантинить запис після N невдалих спроб і прибирає його з журналу", () => {
    const poison = journalDualWrite("routine", "u1", { bad: true });
    const healthy = journalDualWrite("routine", "u1", { ok: true });

    for (let i = 1; i < MAX_DUAL_WRITE_FAILED_ATTEMPTS; i++) {
      expect(recordDualWriteFailure("routine", poison)).toBe(false);
      expect(
        pendingDualWrites("routine", "u1").find((e) => e.id === poison)
          ?.attempts,
      ).toBe(i);
    }
    expect(recordDualWriteFailure("routine", poison)).toBe(true);

    expect(pendingDualWrites("routine", "u1").map((e) => e.id)).toEqual([
      healthy,
    ]);
    const quarantined = JSON.parse(
      localStorage.getItem(DUAL_WRITE_QUARANTINE_KEY) ?? "[]",
    ) as { id: string; attempts: number }[];
    expect(quarantined).toHaveLength(1);
    expect(quarantined[0]).toMatchObject({
      id: poison,
      attempts: MAX_DUAL_WRITE_FAILED_ATTEMPTS,
    });
  });

  it("невідомий id нічого не ламає", () => {
    expect(recordDualWriteFailure("routine", "nope")).toBe(false);
  });
});
