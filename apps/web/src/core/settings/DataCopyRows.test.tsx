/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";

const apiMocks = vi.hoisted(() => ({
  exportData: vi.fn(),
}));
vi.mock("@shared/api", () => ({
  meApi: {
    exportData: apiMocks.exportData,
  },
}));

const downloadString = vi.hoisted(() => vi.fn());
vi.mock("@shared/lib/ui/export", () => ({ downloadString }));

// Збірка файлів перевіряється в `useDataArchive.test.tsx`; тут аркуші й те,
// що вони просять зберегти.
const archive = vi.hoisted(() => ({
  busy: false,
  transactions: [] as { id: string; amount: number; time: number }[],
  saveArchive: vi.fn(),
  saveOperations: vi.fn(),
}));
vi.mock("./useDataArchive", () => ({
  useDataArchive: (onSaved: () => void) => ({
    ...archive,
    saveArchive: (scope: string) => {
      archive.saveArchive(scope);
      if (scope === "all") onSaved();
    },
  }),
}));

// PR-S14: секція тепер питає стан сесії. Мок дає керувати всіма ТРЬОМА
// станами — гість, залогінений і «ще не знаємо» — бо саме третій стан
// відрізняє цей гейт від наївного `!signedIn`.
const authState = vi.hoisted(() => ({
  value: null as { user: unknown; isLoading: boolean } | null,
}));
vi.mock("../auth/AuthContext", () => ({
  useAuthOptional: () => authState.value,
}));

const restore = vi.hoisted(() => ({ apply: vi.fn(), error: vi.fn() }));
vi.mock("../hub/hubBackup", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../hub/hubBackup")>()),
  applyHubBackupPayload: restore.apply,
}));
vi.mock("../hub/useHubRestoreReady", () => ({
  useHubRestoreBlock: () => null,
}));
vi.mock("@shared/hooks/useToast", () => ({
  useToast: () => ({ error: restore.error }),
}));

import { messages } from "@shared/i18n/uk";
import { trackOutboxWrite } from "../syncEngine/outboxCheckpoint";
import { DataCopyRows } from "./DataCopyRows";

const renderRows = () => render(<DataCopyRows />);
/** Експорт акаунта живе в аркуші «Зберегти частину». */
const openPart = () =>
  fireEvent.click(screen.getByRole("button", { name: /Зберегти частину/ }));

describe("DataCopyRows", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    archive.busy = false;
    // Дефолт — «провайдера немає», як було до цієї правки: наявні тести
    // нижче не знають про сесію і не мають почати від неї залежати.
    authState.value = null;
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders the backup panel and data-rights actions", () => {
    renderRows();
    openPart();
    expect(screen.getByText("Відновити з файлу")).toBeInTheDocument();
    expect(screen.getByText("Завантажити JSON")).toBeInTheDocument();
    expect(screen.getByText("Завантажити CSV")).toBeInTheDocument();
    expect(screen.queryByText("Видалити акаунт")).not.toBeInTheDocument();
  });

  it("downloads a server export and shows a success message", async () => {
    apiMocks.exportData.mockResolvedValue({ user: { id: "u1" } });
    renderRows();
    openPart();

    fireEvent.click(screen.getByText("Завантажити JSON"));

    await waitFor(() => {
      expect(apiMocks.exportData).toHaveBeenCalledTimes(1);
    });
    expect(downloadString).toHaveBeenCalledTimes(1);
    const [content, filename, mime] = downloadString.mock.calls[0]!;
    expect(content).toContain('"id": "u1"');
    expect(filename).toMatch(
      /^sergeant-account-export-\d{4}-\d{2}-\d{2}\.json$/,
    );
    expect(mime).toBe("application/json");

    expect(
      await screen.findByText("Серверний експорт завантажено як JSON."),
    ).toBeInTheDocument();
  });

  it("shows an error message when the server export fails", async () => {
    apiMocks.exportData.mockRejectedValue(new Error("nope"));
    renderRows();
    openPart();

    fireEvent.click(screen.getByText("Завантажити JSON"));

    // PR-S14: читаємо з каталогу, а не літералом. Доти тут стояв рядок
    // копії дослівно, тож правка самої копії ламала тест, який про копію
    // не був — він про те, що збій ВЗАГАЛІ показують.
    expect(
      await screen.findByText(messages.dataExport.failed),
    ).toBeInTheDocument();
    expect(downloadString).not.toHaveBeenCalled();
  });

  it("CSV-кнопка віддає CSV, а не той самий JSON під іншим іменем", async () => {
    // Найправдоподібніший баг цієї пари кнопок: обидві ведуть в одну гілку,
    // і користувач отримує файл `.csv` із JSON-вмістом. Excel відкриє його
    // одним стовпчиком зі скобками — тобто «таблиця, щоб подивитись»
    // не працює саме там, де вона єдина причина існування формату.
    apiMocks.exportData.mockResolvedValue({
      user: { id: "u1" },
      data: {
        moduleData: [{ ключ: "значення" }],
        mono: { connection: null, accounts: [], transactions: [] },
        billing: { subscriptions: [] },
        push: { webSubscriptions: [], devices: [] },
        finyk: {},
        fizruk: {},
        nutrition: {},
        routine: { routine_habits: [{ name: "Вода" }] },
        excluded: [],
      },
    });
    renderRows();
    openPart();

    fireEvent.click(screen.getByText("Завантажити CSV"));

    await waitFor(() => expect(downloadString).toHaveBeenCalledTimes(1));
    const [content, filename, mime] = downloadString.mock.calls[0]!;
    expect(mime).toBe("text/csv");
    expect(filename).toMatch(
      /^sergeant-account-export-\d{4}-\d{2}-\d{2}\.csv$/,
    );
    expect(content).toContain("# Дані модулів");
    // Модульні секції їдуть у CSV імʼям таблиці — без них файл знову
    // «повний» лише на вигляд.
    expect(content).toContain("# routine_habits");
    expect(content).toContain("Вода");
    expect(content).toContain("значення");
    // Порожні секції лишаються видимими: «підписок немає» і «рядка про
    // підписки немає» — різні повідомлення про повноту експорту.
    expect(content).toContain("# Підписки");
    expect(content).not.toContain('"user"');
  });

  // PR-S4: регрес у зворотний бік. Якщо блоки колись повернуться сюди
  // копіпастом, розділ знову відповідатиме на питання, яке йому не
  // адресоване, і в приватності лишиться половина відповіді.
  it("PR-S4: розділ більше не несе декларацій про дані — вони в приватності", () => {
    renderRows();
    openPart();
    expect(
      screen.queryByText("Куди їдуть дані для ШІ"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/Якщо Sergeant колись закриється/),
    ).not.toBeInTheDocument();
  });

  // PR-S14. Дві кнопки бʼють у серверний експорт, який для гостя завжди 401.
  // Доти гість натискав їх і читав постфактум «Перевір вхід» — інтерфейс
  // пропонував дію, якої для його стану не існує.
  it("PR-S14: гість бачить, що серверний експорт потребує входу, ДО натискання", () => {
    authState.value = { user: null, isLoading: false };
    renderRows();
    openPart();

    expect(
      screen.getByText("Завантажити JSON").closest("button"),
    ).toBeDisabled();
    expect(
      screen.getByText("Завантажити CSV").closest("button"),
    ).toBeDisabled();
    expect(screen.getByText(/доступний після входу/i)).toBeInTheDocument();
  });

  // Break-test прогнано: на старому коді падає ЛИШЕ тест гостя вище. Два
  // наступні там проходять — бо гейта не було взагалі, тож кнопки були
  // ввімкнені завжди. Вони лишаються свідомо, але як піни на інваріант
  // («гейт не має зачепити нікого зайвого»), а не як докази дефекту.
  it("PR-S14: залогінений користувач кнопок не втрачає", () => {
    authState.value = { user: { id: "u1" }, isLoading: false };
    renderRows();
    openPart();

    expect(
      screen.getByText("Завантажити JSON").closest("button"),
    ).not.toBeDisabled();
    expect(
      screen.queryByText(/доступний після входу/i),
    ).not.toBeInTheDocument();
  });

  // Найважливіший із трьох: доки сесія гідрується, стверджувати НЕ МОЖНА.
  // Наївний `!signedIn` тут показав би «увійди» кожному залогіненому на
  // частку секунди — рівно дефект, який PR-S2 лікував у сусідній секції.
  it("PR-S14: поки сесія не відома, нічого не стверджує", () => {
    authState.value = { user: null, isLoading: true };
    renderRows();
    openPart();

    expect(
      screen.getByText("Завантажити JSON").closest("button"),
    ).not.toBeDisabled();
    expect(
      screen.queryByText(/доступний після входу/i),
    ).not.toBeInTheDocument();
  });

  describe("архів", () => {
    const at = (iso: string) => Date.parse(iso) / 1000;

    beforeEach(() => {
      localStorage.clear();
      archive.transactions = [
        { id: "грудень", amount: -100, time: at("2026-12-05T10:00:00Z") },
        { id: "листопад", amount: -100, time: at("2026-11-05T10:00:00Z") },
      ];
    });

    it("«Зберегти все» просить повний архів і показує дату копії", () => {
      renderRows();
      fireEvent.click(screen.getByRole("button", { name: "Зберегти все" }));
      expect(archive.saveArchive).toHaveBeenCalledWith("all");
      expect(screen.getByText(/Остання копія/)).toBeInTheDocument();
    });

    it("блокує відновлення, доки збирається локальний архів", () => {
      archive.busy = true;
      const { rerender } = renderRows();
      const restoreButton = screen.getByRole("button", {
        name: "Відновити з файлу",
      });
      expect(restoreButton).toBeDisabled();

      archive.busy = false;
      rerender(<DataCopyRows />);
      expect(restoreButton).toBeEnabled();
    });

    it("блокує локальні експорти, доки відновлення пише дані й чергу синхронізації", async () => {
      let finishApply!: () => void;
      let failOutbox!: (error: Error) => void;
      const apply = new Promise<void>((resolve) => {
        finishApply = resolve;
      });
      const outbox = new Promise<void>((_, reject) => {
        failOutbox = reject;
      });
      restore.apply.mockImplementationOnce(() => {
        trackOutboxWrite(outbox);
        return apply;
      });

      const { container } = renderRows();
      const file = new File(
        [
          JSON.stringify({
            kind: "hub-backup",
            schemaVersion: 1,
            routine: { habits: [], completions: {} },
          }),
        ],
        "restore.json",
        { type: "application/json" },
      );
      fireEvent.change(container.querySelector('input[type="file"]')!, {
        target: { files: [file] },
      });
      fireEvent.click(
        await screen.findByRole("button", { name: "Додати відсутнє" }),
      );
      expect(restore.apply).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

      try {
        const saveAll = screen.getByRole("button", { name: "Зберегти все" });
        expect.soft(saveAll).toBeDisabled();
        fireEvent.click(saveAll);
        expect.soft(archive.saveArchive).not.toHaveBeenCalled();

        await act(async () => finishApply());
        expect.soft(saveAll).toBeDisabled();

        fireEvent.click(
          screen.getByRole("button", { name: /Що буде в архіві/ }),
        );
        const contents = screen.getByRole("dialog", {
          name: "Що буде в архіві",
        });
        const saveFromContents = within(contents).getByRole("button", {
          name: "Зберегти все",
        });
        expect.soft(saveFromContents).toBeDisabled();
        fireEvent.keyDown(document, { key: "Escape" });

        openPart();
        const saveFinyk = screen.getByRole("button", {
          name: "Зберегти: Лише Фінік",
        });
        const saveMonth = screen.getByRole("button", {
          name: "Зберегти: Операції за місяць",
        });
        expect.soft(saveFinyk).toBeDisabled();
        expect.soft(saveMonth).toBeDisabled();
        fireEvent.click(saveFinyk);
        fireEvent.click(saveMonth);
        expect.soft(archive.saveArchive).not.toHaveBeenCalled();
        expect.soft(archive.saveOperations).not.toHaveBeenCalled();

        await act(async () => failOutbox(new Error("SQLITE_BUSY")));
        expect(restore.error).toHaveBeenCalledWith(
          expect.stringContaining("не всі стали в чергу синхронізації"),
          undefined,
          expect.anything(),
        );
        expect(saveFinyk).toBeEnabled();
        expect(saveMonth).toBeEnabled();
        fireEvent.keyDown(document, { key: "Escape" });
        expect(saveAll).toBeEnabled();
      } finally {
        await act(async () => {
          finishApply();
          failOutbox(new Error("SQLITE_BUSY"));
        });
      }
    });

    it("«Лише Фінік» просить лише його і дату повної копії не рухає", () => {
      renderRows();
      openPart();
      fireEvent.click(
        screen.getByRole("button", { name: "Зберегти: Лише Фінік" }),
      );
      expect(archive.saveArchive).toHaveBeenCalledWith("finyk");
      expect(screen.queryByText(/Остання копія/)).not.toBeInTheDocument();
    });

    it("операції за місяць беруть лише обраний місяць", () => {
      renderRows();
      openPart();
      fireEvent.change(screen.getByLabelText("Місяць"), {
        target: { value: "2026-11" },
      });
      fireEvent.click(
        screen.getByRole("button", { name: "Зберегти: Операції за місяць" }),
      );
      expect(archive.saveOperations).toHaveBeenCalledWith(
        [archive.transactions[1]],
        "2026-11",
      );
    });

    it("без операцій замість вибору місяця стоїть пояснення", () => {
      archive.transactions = [];
      renderRows();
      openPart();
      expect(screen.getByText("Операцій ще немає")).toBeInTheDocument();
      expect(screen.queryByLabelText("Місяць")).not.toBeInTheDocument();
    });

    it("«Що буде в архіві» рахує записи й каже, чого там немає", () => {
      renderRows();
      fireEvent.click(screen.getByRole("button", { name: /Що буде в архіві/ }));
      expect(screen.getByText("Операції").closest("li")).toHaveTextContent("2");
      expect(
        screen.getByText("Ліміти, цілі й регулярні платежі").closest("li"),
      ).toHaveTextContent("0");
      expect(screen.getByText(/доступ до Monobank/)).toBeInTheDocument();
      // Поки сесія не відома, «живуть лише тут» не стверджуємо.
      expect(screen.queryByText(/лише на цьому пристрої/)).toBeNull();
    });

    it("гостю каже, що записи живуть лише на цьому пристрої", () => {
      authState.value = { user: null, isLoading: false };
      renderRows();
      fireEvent.click(screen.getByRole("button", { name: /Що буде в архіві/ }));
      expect(screen.getByText(/лише на цьому пристрої/)).toBeInTheDocument();
    });
  });
});
