// Резолвер спільного кешу категорій (фаза Б). Без мережі й без БД: модель і
// запис у кеш підставлені залежностями, годинник керований.
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import {
  DEFAULT_RESOLVER_LIMITS,
  createPantryCategoryResolver,
  type ResolverDeps,
} from "./pantryCategoryResolver.js";
import type { ModelAnswer } from "./pantryCategoryModel.js";

const OK_MEAT: ModelAnswer = {
  ok: true,
  categoryId: "meat",
  audit: { model: "m", category: "meat" },
};

function setup(over: Partial<ResolverDeps> = {}) {
  const clock = { t: 1_000_000 };
  const ask = vi.fn<ResolverDeps["ask"]>(async () => OK_MEAT);
  const store = vi.fn<ResolverDeps["store"]>(async () => true);
  // Глобальний бакет години: той самий принцип, що в `getPerTargetRateLimit`
  // (фіксоване вікно, `count > limit` блокує), на керованому годиннику.
  const buckets = new Map<number, number>();
  const consumeHourlyCall = vi.fn(async (limit: number) => {
    const w = Math.floor(clock.t / 3_600_000);
    const n = (buckets.get(w) ?? 0) + 1;
    buckets.set(w, n);
    return n <= limit;
  });
  const deps: ResolverDeps = {
    ask,
    store,
    exists: vi.fn(async () => false),
    consumeHourlyCall,
    budgetBreached: () => false,
    now: () => clock.t,
    catalogVersion: 7,
    limits: { ...DEFAULT_RESOLVER_LIMITS },
    ...over,
  };
  // Дефолтні моки підміняються `over`, тож віддаємо ті, що справді в `deps`.
  return {
    resolver: createPantryCategoryResolver(deps),
    ask: deps.ask as Mock<ResolverDeps["ask"]>,
    store: deps.store as Mock<ResolverDeps["store"]>,
    exists: deps.exists as Mock<ResolverDeps["exists"]>,
    consumeHourlyCall,
    clock,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("резолвер: успіх", () => {
  it("питає модель і пише відповідь у кеш із версією каталогу", async () => {
    const { resolver, ask, store } = setup();
    expect(resolver.schedule("слойка з індичкою")).toBe("scheduled");
    await resolver.idle();
    expect(ask).toHaveBeenCalledExactlyOnceWith("слойка з індичкою");
    expect(store).toHaveBeenCalledExactlyOnceWith({
      nameNorm: "слойка з індичкою",
      catalogVersion: 7,
      categoryId: "meat",
      modelResponse: { model: "m", category: "meat" },
    });
  });

  it("schedule повертається одразу: модель не чекається", async () => {
    let release: (a: ModelAnswer) => void = () => {};
    const ask = vi.fn(() => new Promise<ModelAnswer>((r) => (release = r)));
    const { resolver, store } = setup({ ask });
    expect(resolver.schedule("нут")).toBe("scheduled");
    // Модель ще не відповіла, а виклик уже повернувся.
    expect(store).not.toHaveBeenCalled();
    expect(resolver.stats()).toEqual({ running: 1, queued: 0 });
    await vi.waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
    release(OK_MEAT);
    await resolver.idle();
    expect(store).toHaveBeenCalledTimes(1);
  });
});

describe("гейт 3: одна назва дає рівно один виклик моделі", () => {
  it("паралельні запити однієї назви зливаються в один виклик", async () => {
    const { resolver, ask, store } = setup();
    const outcomes = [
      resolver.schedule("пампушка часникова"),
      resolver.schedule("пампушка часникова"),
      resolver.schedule("пампушка часникова"),
    ];
    expect(outcomes).toEqual(["scheduled", "in_flight", "in_flight"]);
    await resolver.idle();
    expect(ask).toHaveBeenCalledTimes(1);
    expect(store).toHaveBeenCalledTimes(1);
  });

  it("назва в черзі (не в роботі) теж не дублюється", async () => {
    let release: (a: ModelAnswer) => void = () => {};
    const { resolver, ask } = setup({
      ask: vi.fn(() => new Promise<ModelAnswer>((r) => (release = r))),
      limits: { ...DEFAULT_RESOLVER_LIMITS, concurrency: 1 },
    });
    resolver.schedule("а");
    expect(resolver.schedule("б")).toBe("scheduled");
    expect(resolver.schedule("б")).toBe("in_flight");
    expect(resolver.stats()).toEqual({ running: 1, queued: 1 });
    await vi.waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
    release(OK_MEAT);
    await vi.waitFor(() => expect(ask).toHaveBeenCalledTimes(2));
    release(OK_MEAT);
    await resolver.idle();
    expect(ask).toHaveBeenCalledTimes(2);
  });
});

describe("§6: деградація не пише в кеш", () => {
  it.each([
    "unavailable",
    "bad_output",
    "out_of_catalog",
    "low_confidence_other",
  ] as const)("%s: у кеш нічого, назва на охолодженні", async (failure) => {
    const { resolver, store, ask } = setup({
      ask: vi.fn(async () => ({ ok: false as const, failure })),
    });
    resolver.schedule("нут");
    await resolver.idle();
    expect(store).not.toHaveBeenCalled();
    // Охолодження: повторний запит одразу не б'є модель.
    expect(resolver.schedule("нут")).toBe("deferred");
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("кидок моделі = недоступність, без падіння й без запису", async () => {
    const { resolver, store } = setup({
      ask: vi.fn(async () => {
        throw new Error("network");
      }),
    });
    resolver.schedule("нут");
    await resolver.idle();
    expect(store).not.toHaveBeenCalled();
  });

  it("після охолодження назву можна спитати знову", async () => {
    const asks: ModelAnswer[] = [
      { ok: false, failure: "unavailable" },
      OK_MEAT,
    ];
    const { resolver, ask, store, clock } = setup({
      ask: vi.fn(async () => asks.shift() as ModelAnswer),
    });
    resolver.schedule("нут");
    await resolver.idle();
    clock.t += DEFAULT_RESOLVER_LIMITS.unavailableCooldownMs + 1;
    expect(resolver.schedule("нут")).toBe("scheduled");
    await resolver.idle();
    expect(ask).toHaveBeenCalledTimes(2);
    expect(store).toHaveBeenCalledTimes(1);
  });

  it("відкинута відповідь охолоджується довше за збій доступності", async () => {
    const { resolver, clock } = setup({
      ask: vi.fn(async () => ({
        ok: false as const,
        failure: "out_of_catalog" as const,
      })),
    });
    resolver.schedule("нут");
    await resolver.idle();
    clock.t += DEFAULT_RESOLVER_LIMITS.unavailableCooldownMs + 1;
    expect(resolver.schedule("нут")).toBe("deferred");
    clock.t += DEFAULT_RESOLVER_LIMITS.rejectedCooldownMs;
    expect(resolver.schedule("нут")).toBe("scheduled");
    await resolver.idle();
  });

  it("помилка запису в БД не падає й не лишає назву без охолодження", async () => {
    const { resolver, ask } = setup({
      store: vi.fn(async () => {
        throw new Error("db down");
      }),
    });
    resolver.schedule("нут");
    await resolver.idle();
    expect(resolver.schedule("нут")).toBe("deferred");
    expect(ask).toHaveBeenCalledTimes(1);
  });
});

describe("запобіжники витрат", () => {
  it("денний стоп бюджету: модель не питаємо", async () => {
    const { resolver, ask } = setup({ budgetBreached: () => true });
    expect(resolver.schedule("нут")).toBe("deferred");
    await resolver.idle();
    expect(ask).not.toHaveBeenCalled();
  });

  it("бюджет, що впав, поки назва стояла в черзі, теж зупиняє виклик", async () => {
    let breached = false;
    let release: (a: ModelAnswer) => void = () => {};
    const { resolver, ask } = setup({
      budgetBreached: () => breached,
      ask: vi.fn(() => new Promise<ModelAnswer>((r) => (release = r))),
      limits: { ...DEFAULT_RESOLVER_LIMITS, concurrency: 1 },
    });
    resolver.schedule("а");
    resolver.schedule("б");
    await vi.waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
    breached = true;
    release(OK_MEAT);
    await resolver.idle();
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("годинна стеля викликів: понад неї deferred, наступної години знову можна", async () => {
    const { resolver, ask, clock } = setup({
      limits: { ...DEFAULT_RESOLVER_LIMITS, maxCallsPerHour: 2 },
    });
    clock.t = 0;
    resolver.schedule("а");
    await resolver.idle();
    resolver.schedule("б");
    await resolver.idle();
    resolver.schedule("в");
    await resolver.idle();
    expect(ask).toHaveBeenCalledTimes(2);
    // «в» не питали, назва на охолодженні як після недоступності.
    expect(resolver.schedule("в")).toBe("deferred");
    clock.t += DEFAULT_RESOLVER_LIMITS.unavailableCooldownMs + 1;
    // Те саме вікно години: бакет усе ще повний.
    resolver.schedule("в");
    await resolver.idle();
    expect(ask).toHaveBeenCalledTimes(2);
    clock.t = 3_600_001;
    expect(resolver.schedule("в")).toBe("scheduled");
    await resolver.idle();
    expect(ask).toHaveBeenCalledTimes(3);
  });

  it("стеля годин живе поза процесом: ліміт передається в спільний бакет", async () => {
    const { resolver, consumeHourlyCall } = setup({
      limits: { ...DEFAULT_RESOLVER_LIMITS, maxCallsPerHour: 7 },
    });
    resolver.schedule("а");
    await resolver.idle();
    expect(consumeHourlyCall).toHaveBeenCalledExactlyOnceWith(7);
  });

  it("черга обмежена: зайве відкидається, клієнт перепитає", () => {
    const { resolver } = setup({
      ask: vi.fn(() => new Promise<ModelAnswer>(() => {})),
      limits: { ...DEFAULT_RESOLVER_LIMITS, concurrency: 1, maxQueue: 2 },
    });
    expect(resolver.schedule("а")).toBe("scheduled"); // у роботі
    expect(resolver.schedule("б")).toBe("scheduled"); // черга 1
    expect(resolver.schedule("в")).toBe("scheduled"); // черга 2
    expect(resolver.schedule("г")).toBe("deferred");
  });

  it("паралельність не перевищує ліміт", async () => {
    let live = 0;
    let peak = 0;
    const { resolver } = setup({
      ask: vi.fn(async () => {
        live += 1;
        peak = Math.max(peak, live);
        await new Promise((r) => setTimeout(r, 5));
        live -= 1;
        return OK_MEAT;
      }),
      limits: { ...DEFAULT_RESOLVER_LIMITS, concurrency: 2 },
    });
    for (const n of ["а", "б", "в", "г", "д"]) resolver.schedule(n);
    await resolver.idle();
    expect(peak).toBe(2);
  });
});

describe("гейт 3 між запитами (m6)", () => {
  it("рішення зʼявилось, поки назва чекала: модель не питаємо удруге", async () => {
    // Запит Б промахнувся в кеші, задача А встигла записати й зняти inFlight;
    // `schedule` для Б ставить нову задачу, але наявність рядка її зупиняє.
    const { resolver, ask, store, exists, consumeHourlyCall } = setup();
    resolver.schedule("нут"); // задача А
    await resolver.idle();
    expect(store).toHaveBeenCalledTimes(1);
    exists.mockResolvedValue(true); // у БД рядок уже є
    expect(resolver.schedule("нут")).toBe("scheduled"); // запит Б
    await resolver.idle();
    expect(ask).toHaveBeenCalledTimes(1);
    expect(store).toHaveBeenCalledTimes(1);
    // Наявну назву годинна стеля не їсть.
    expect(consumeHourlyCall).toHaveBeenCalledTimes(1);
  });

  it("перевірка наявності падає: назва на охолодженні, модель не питаємо", async () => {
    const { resolver, ask, exists } = setup();
    exists.mockRejectedValue(new Error("db down"));
    resolver.schedule("нут");
    await resolver.idle();
    expect(ask).not.toHaveBeenCalled();
    expect(resolver.schedule("нут")).toBe("deferred");
  });
});
