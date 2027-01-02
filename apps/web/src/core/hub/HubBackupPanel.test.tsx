// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  act,
  render,
  screen,
  fireEvent,
  waitFor,
} from "@testing-library/react";

// ─── Collaborator mocks ───────────────────────────────────────────────────────

const buildPayloadMock = vi.fn((_opts?: unknown) => ({
  kind: "hub-backup",
  schemaVersion: 1,
}));
const applyPayloadMock = vi.fn(
  (_data?: unknown, _options?: unknown): Promise<void> | undefined => undefined,
);
const downloadJsonMock = vi.fn((_filename?: unknown, _payload?: unknown) =>
  Promise.resolve(),
);

// Adversarial review (backup group) #1: компонент тепер викликає
// `isHubBackupPayload` для валідації файлу ДО відкриття діалогу
// підтвердження. Це дзеркалить реальну реалізацію в `hubBackup.ts`
// (навмисно тримається з нею в синхроні — якщо перевірка форми там
// зміниться, онови і тут) замість того, щоб тягнути реальний модуль, який
// притягнув би storage-модулі finyk/fizruk/routine/nutrition, яких інші
// моки нижче навмисно уникають.
const isHubBackupPayloadMock = vi.fn(
  (parsed: unknown) =>
    parsed != null &&
    typeof parsed === "object" &&
    !Array.isArray(parsed) &&
    (parsed as Record<string, unknown>)["kind"] === "hub-backup" &&
    typeof (parsed as Record<string, unknown>)["schemaVersion"] === "number",
);

vi.mock("./hubBackup", () => ({
  buildHubBackupPayload: (opts: unknown) => buildPayloadMock(opts),
  applyHubBackupPayload: (data: unknown, options: unknown) =>
    applyPayloadMock(data, options),
  assertHubBackupPayload: (data: unknown) => {
    if (!isHubBackupPayloadMock(data)) {
      throw new Error("Некоректний файл резервної копії Hub.");
    }
  },
}));

// Готовність і акаунт керуються тестом. Реальний хук тягнув би storage-модулі
// чотирьох доменів, яких решта моків цього файлу свідомо уникає.
const readyState: { value: "loading" | "failed" | "storage" | "sync" | null } =
  {
    value: null,
  };
vi.mock("./useHubRestoreReady", () => ({
  useHubRestoreBlock: () => readyState.value,
}));
const authState: { value: { user: { id: string } | null } | null } = {
  value: null,
};
vi.mock("../auth/AuthContext", () => ({
  useAuthOptional: () => authState.value,
}));

vi.mock("@sergeant/shared", async () => {
  const actual =
    await vi.importActual<typeof import("@sergeant/shared")>(
      "@sergeant/shared",
    );
  return {
    ...actual,
    downloadJson: (filename: unknown, payload: unknown) =>
      downloadJsonMock(filename, payload),
  };
});

const toastErrorMock = vi.fn();
vi.mock("@shared/hooks/useToast", () => ({
  useToast: () => ({
    error: toastErrorMock,
    success: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    show: vi.fn(),
  }),
}));

import { trackOutboxWrite } from "../syncEngine/outboxCheckpoint";
import {
  __resetActiveSqliteVfsForTests,
  noteActiveSqliteVfs,
} from "../db/storageBackendState";
import { createZip } from "@shared/lib/files/zip";
import { HubBackupPanel } from "./HubBackupPanel";

// Реалістичний повний експорт — один не-`version` ключ під `finyk` і truthy
// (навіть якщо порожнє) значення для кожного з інших трьох модулів. Це та
// форма, яку `sectionsThatWillBeOverwritten` у компоненті читає, щоб
// вирішити, які з чотирьох модулів назвати в діалозі підтвердження.
const FULL_BACKUP_PAYLOAD = {
  kind: "hub-backup",
  schemaVersion: 1,
  finyk: { accounts: [] },
  fizruk: {},
  routine: {},
  nutrition: {},
};

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("HubBackupPanel", () => {
  beforeEach(() => {
    // `clearAllMocks` скидає лише історію викликів, а не реалізацію,
    // передану в `vi.fn(...)` на рівні модуля, тож `isHubBackupPayloadMock`
    // і далі коректно працює між тестами без повторного озброєння тут.
    vi.clearAllMocks();
    readyState.value = null;
    authState.value = null;
  });

  afterEach(() => {
    vi.clearAllMocks();
    __resetActiveSqliteVfsForTests();
    // Adversarial review (backup group) #6: раніше це жило в кінці кожного
    // окремого тіла тесту. Якщо раніший `expect` у тесті кидав виняток
    // (саме це стається на L-5-регресії — див. коментар до
    // `selectBackupFile` нижче), застаблений `location` протікав у наступні
    // тести, які потім падали з неповʼязаних причин (відсутні
    // `location.href`/`origin`). Централізація cleanup тут робить його
    // безумовним.
    vi.unstubAllGlobals();
  });

  it("показує вміст над кнопкою відновлення", () => {
    render(
      <HubBackupPanel>
        <button type="button">Зберегти все</button>
      </HubBackupPanel>,
    );
    expect(screen.getByText("Зберегти все")).toBeTruthy();
    expect(screen.getByText("Відновити з файлу")).toBeTruthy();
  });

  it("import button triggers the hidden file input click", async () => {
    render(<HubBackupPanel />);
    const fileInput = document.querySelector(
      "input[type='file']",
    ) as HTMLInputElement;
    const clickSpy = vi.spyOn(fileInput, "click");
    fireEvent.click(screen.getByText("Відновити з файлу"));
    expect(clickSpy).toHaveBeenCalledTimes(1);
  });

  // Обирає заданий (уже серіалізовний) payload через прихований file-інпут.
  // НЕ чекає на діалог — виклики, що очікують його відкриття, роблять це
  // явно; ті, що очікують негайну помилку (§1 нижче), — ні.
  async function selectBackupFile(payload: unknown, filename = "backup.json") {
    const fileInput = document.querySelector(
      "input[type='file']",
    ) as HTMLInputElement;
    const file = new File([JSON.stringify(payload)], filename, {
      type: "application/json",
    });
    await act(async () => {
      Object.defineProperty(fileInput, "files", {
        value: [file],
        configurable: true,
      });
      fireEvent.change(fileInput);
    });
  }

  async function selectZip(files: { name: string; text: string }[]) {
    const fileInput = document.querySelector(
      "input[type='file']",
    ) as HTMLInputElement;
    await act(async () => {
      Object.defineProperty(fileInput, "files", {
        value: [new File([createZip(files)], "sergeant-2026-12-25.zip")],
        configurable: true,
      });
      fireEvent.change(fileInput);
    });
  }

  it("архів «Зберегти все» відкриває той самий діалог, що й JSON", async () => {
    render(<HubBackupPanel />);
    await selectZip([
      { name: "Фінік/Операції.csv", text: "Дата" },
      { name: "Відновлення.json", text: JSON.stringify(FULL_BACKUP_PAYLOAD) },
    ]);
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("Фінік");
    expect(applyPayloadMock).not.toHaveBeenCalled();
  });

  it("архів без файлу відновлення каже про це, а не відкриває діалог", async () => {
    render(<HubBackupPanel />);
    await selectZip([{ name: "Фінік/Операції.csv", text: "Дата" }]);
    await waitFor(() =>
      expect(toastErrorMock).toHaveBeenCalledWith(
        "В архіві немає файлу для відновлення. Обери інший.",
        undefined,
        expect.anything(),
      ),
    );
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  // Adversarial review (backup group) #5: попередній коментар тут
  // стверджував, що без L-5-фіксу перевірки нижче впадуть з "expected spy
  // to not have been called". Це неправильно — видалення фіксу взагалі не
  // міняє `selectBackupFile`, воно міняє те, чи рендериться `ConfirmDialog`
  // взагалі. Без фіксу впаде саме цей `waitFor`, після дефолтного ~1s
  // таймауту, з "Unable to find role 'alertdialog'" — кожен тест нижче, що
  // викликає цей хелпер, платить цю ціну при регресії, а не лише перший.
  async function selectValidBackupFile() {
    await selectBackupFile(FULL_BACKUP_PAYLOAD);
    await waitFor(() =>
      expect(screen.getByRole("alertdialog")).toBeInTheDocument(),
    );
  }

  // L-5 (P1): регресія, яку ловить цей блок — раніше вибір файлу ОДРАЗУ
  // викликав applyHubBackupPayload (перетираючи витрати, борги, звички,
  // тренування й харчування всіх чотирьох модулів) і робив reload, без
  // жодного підтвердження.
  it("selecting a valid backup file opens a confirmation dialog naming what will be overwritten, without applying yet", async () => {
    const reloadMock = vi.fn();
    vi.stubGlobal("location", { reload: reloadMock });

    render(<HubBackupPanel />);
    await selectValidBackupFile();

    expect(applyPayloadMock).not.toHaveBeenCalled();
    expect(reloadMock).not.toHaveBeenCalled();

    const dialog = screen.getByRole("alertdialog");
    expect(dialog.textContent).toContain("Фінік");
    expect(dialog.textContent).toContain("Фізрук");
    expect(dialog.textContent).toContain("Рутина");
    expect(dialog.textContent).toContain("Їжа");
  });

  // Adversarial review (backup group) #2/#4 (HIGH/MEDIUM): до цього фіксу
  // діалог завжди називав усі чотири модулі зі статичного списку, незалежно
  // від того, що насправді містив обраний файл — файл лише з `finyk`
  // усе одно попереджав про стирання Фізрук/Рутина/Їжа. Саме цей тест
  // впав би проти дофіксового статичного списку (він завжди містив усі
  // чотири рядки) і падає зараз, якщо динамічний вивід регресує назад у
  // статичний список.
  it("confirmation dialog names only the modules actually present in the file, not a static worst-case list", async () => {
    render(<HubBackupPanel />);
    await selectBackupFile({
      kind: "hub-backup",
      schemaVersion: 1,
      finyk: { accounts: [] },
      // routine / fizruk / nutrition навмисно відсутні — наприклад ручний
      // обрізаний експорт, або модуль, з якого ще нема чого експортувати.
    });
    await waitFor(() =>
      expect(screen.getByRole("alertdialog")).toBeInTheDocument(),
    );

    const dialog = screen.getByRole("alertdialog");
    expect(dialog.textContent).toContain("Фінік");
    expect(dialog.textContent).not.toContain("Фізрук");
    expect(dialog.textContent).not.toContain("Рутина");
    expect(dialog.textContent).not.toContain("Їжа");
  });

  // Дефект #3 (CodeRabbit post-merge review PR #756): `applyHubBackupPayload`
  // (`hubBackup.ts`) застосовує й секцію `hub` (`lastModule`/`chatHistory`),
  // але `sectionsThatWillBeOverwritten` про неї раніше мовчала — бекап лише
  // з `hub` показував ПОРОЖНІЙ список замість переліку того, що реально буде
  // перетерто.
  it("names the Hub section when the file contains only `hub`, not the empty-warning fallback", async () => {
    render(<HubBackupPanel />);
    await selectBackupFile({
      kind: "hub-backup",
      schemaVersion: 1,
      hub: { lastModule: "finyk" },
      // finyk / fizruk / routine / nutrition навмисно відсутні — hub-only
      // експорт (наприклад лише `includeChat: true` без даних модулів).
    });
    await waitFor(() =>
      expect(screen.getByRole("alertdialog")).toBeInTheDocument(),
    );

    const dialog = screen.getByRole("alertdialog");
    expect(dialog.textContent).toContain("Hub");
    expect(dialog.textContent).not.toContain(
      "Цей файл не містить даних Фініка, Фізрука, Рутини чи Їжі",
    );
  });

  // Adversarial review (backup group) #1 (HIGH): до цього фіксу валідація
  // форми жила лише всередині `applyHubBackupPayload`, який запускався
  // ПІСЛЯ того, як юзер підтвердив діалог "це незворотно". Вибір валідного
  // JSON, який просто не є hub backup (наприклад `package.json`), відкривав
  // те саме попередження про незворотне перезаписування, і єдиний спосіб
  // дізнатись, що файл неправильний, — натиснути деструктивну кнопку
  // "Перезаписати".
  it("selecting valid JSON that is not a hub backup shows an error immediately, without opening the confirmation dialog", async () => {
    const reloadMock = vi.fn();
    vi.stubGlobal("location", { reload: reloadMock });

    render(<HubBackupPanel />);
    await selectBackupFile(
      { name: "@sergeant/web", version: "1.0.0" },
      "package.json",
    );

    await waitFor(() =>
      expect(toastErrorMock).toHaveBeenCalledWith(
        "Некоректний файл резервної копії Hub.",
        undefined,
        expect.objectContaining({ label: "Обрати інший" }),
      ),
    );
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(applyPayloadMock).not.toHaveBeenCalled();
    expect(reloadMock).not.toHaveBeenCalled();
  });

  it("confirming the import dialog applies the backup and reloads the page", async () => {
    const reloadMock = vi.fn();
    vi.stubGlobal("location", { reload: reloadMock });

    render(<HubBackupPanel />);
    await selectValidBackupFile();

    fireEvent.click(screen.getByRole("button", { name: "Додати відсутнє" }));

    await waitFor(() => expect(applyPayloadMock).toHaveBeenCalledTimes(1));
    expect(applyPayloadMock).toHaveBeenCalledWith(FULL_BACKUP_PAYLOAD, {
      mode: "merge",
    });
    expect(reloadMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  // L-5 (P1): скасування має лишати дані недоторканими і НЕ робити reload.
  it("cancelling the import dialog leaves data untouched and does not reload", async () => {
    const reloadMock = vi.fn();
    vi.stubGlobal("location", { reload: reloadMock });

    render(<HubBackupPanel />);
    await selectValidBackupFile();

    // І кнопка-скрим (індекс 0), і футерна кнопка (остання) мають
    // доступну назву "Скасувати" й обидві викликають той самий `onCancel`
    // (`ConfirmDialog.tsx`: кнопка скриму + вторинна кнопка футера) — який
    // саме індекс клікати, не є суттєвим для цієї перевірки. Клікаємо
    // футерну кнопку як більш очевидну з двох.
    const cancelButtons = screen.getAllByRole("button", { name: "Скасувати" });
    fireEvent.click(cancelButtons[cancelButtons.length - 1] as HTMLElement);

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(applyPayloadMock).not.toHaveBeenCalled();
    expect(reloadMock).not.toHaveBeenCalled();
  });

  it("runImport: invalid JSON calls toast.error and does NOT reload", async () => {
    const reloadMock = vi.fn();
    vi.stubGlobal("location", { reload: reloadMock });

    render(<HubBackupPanel />);
    const fileInput = document.querySelector(
      "input[type='file']",
    ) as HTMLInputElement;

    const badFile = new File(["{bad json"], "bad.json", {
      type: "application/json",
    });

    await act(async () => {
      Object.defineProperty(fileInput, "files", {
        value: [badFile],
        configurable: true,
      });
      fireEvent.change(fileInput);
    });

    expect(applyPayloadMock).not.toHaveBeenCalled();
    await waitFor(() => expect(toastErrorMock).toHaveBeenCalledTimes(1));
    expect(reloadMock).not.toHaveBeenCalled();
  });

  // Дефект #4 (CodeRabbit post-merge review PR #756): без `onerror` збій
  // `readAsText` (пошкоджений файл, обрив читання) не давав ні тосту, ні
  // скинутого значення інпута — повторний вибір ТОГО САМОГО файлу після
  // цього не запускав `onChange` знову. Справжній `FileReader` у jsdom не
  // вміє штучно впасти на звичайному `File`, тож стабимо глобальний клас,
  // щоб змусити `readAsText` викликати саме `onerror`.
  it("runImport: FileReader onerror calls toast.error and resets the input value", async () => {
    const reloadMock = vi.fn();
    vi.stubGlobal("location", { reload: reloadMock });

    class FailingFileReader {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      result: string | null = null;
      // `r.error` тут навмисно не читається компонентом — DOMException не
      // `instanceof Error`, тож onerror показує фіксований текст (див.
      // коментар у `HubBackupPanel.tsx`).
      error = new DOMException("boom", "NotReadableError");
      readAsText() {
        queueMicrotask(() => this.onerror?.());
      }
    }
    vi.stubGlobal("FileReader", FailingFileReader);

    render(<HubBackupPanel />);
    const fileInput = document.querySelector(
      "input[type='file']",
    ) as HTMLInputElement;
    const file = new File(["irrelevant"], "backup.json", {
      type: "application/json",
    });

    await act(async () => {
      Object.defineProperty(fileInput, "files", {
        value: [file],
        configurable: true,
      });
      // Засіваємо непорожнє значення ДО зміни: справжній `.value` файлового
      // інпута лишався б порожнім і без будь-якого фіксу (jsdom, як і
      // браузери, не дозволяє програмно ставити довільний непорожній рядок
      // напряму — лише порожній), тож без цього кроку фінальний
      // `expect(fileInput.value).toBe("")` нижче проходив би НАВІТЬ ЯКЩО
      // `onerror` компонента взагалі нічого не скидає (вакуумна перевірка).
      // Переозначаємо дескриптор так само, як для `files` вище, щоб обійти
      // нативне обмеження і зробити reset у `onerror` дійсно спостережним.
      Object.defineProperty(fileInput, "value", {
        value: "C:\\fakepath\\backup.json",
        writable: true,
        configurable: true,
      });
      fireEvent.change(fileInput);
    });

    await waitFor(() =>
      expect(toastErrorMock).toHaveBeenCalledWith(
        "Не вдалось прочитати файл",
        undefined,
        expect.objectContaining({ label: "Обрати інший" }),
      ),
    );
    expect(fileInput.value).toBe("");
    expect(applyPayloadMock).not.toHaveBeenCalled();
    expect(reloadMock).not.toHaveBeenCalled();
  });

  it("runImport: applyHubBackupPayload throwing after confirmation surfaces via toast.error", async () => {
    applyPayloadMock.mockImplementationOnce(() => {
      throw new Error("Некоректний файл резервної копії Hub.");
    });
    const reloadMock = vi.fn();
    vi.stubGlobal("location", { reload: reloadMock });

    render(<HubBackupPanel />);
    await selectValidBackupFile();
    fireEvent.click(screen.getByRole("button", { name: "Додати відсутнє" }));

    await waitFor(() =>
      expect(toastErrorMock).toHaveBeenCalledWith(
        "Некоректний файл резервної копії Hub.",
        undefined,
        expect.objectContaining({ label: "Обрати інший" }),
      ),
    );
    expect(reloadMock).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  // ─── data-34: людські тексти й повний перелік зрізів Фізрука ────────────────

  it("технічний Error з англомовним текстом показується загальним людським текстом", async () => {
    applyPayloadMock.mockImplementationOnce(() => {
      throw new TypeError(
        "Cannot read properties of null (reading 'archived')",
      );
    });
    vi.stubGlobal("location", { reload: vi.fn() });

    render(<HubBackupPanel />);
    await selectValidBackupFile();
    fireEvent.click(screen.getByRole("button", { name: "Додати відсутнє" }));

    await waitFor(() => expect(toastErrorMock).toHaveBeenCalled());
    const shown = String(toastErrorMock.mock.calls[0]?.[0]);
    expect(shown).not.toMatch(/Cannot read/);
    expect(shown).toMatch(/Не вдалось імпортувати файл/);
  });

  it("діалог для файлу з Фізруком перелічує всі зрізи, а не лише тренування", async () => {
    render(<HubBackupPanel />);
    await selectValidBackupFile();
    const dialog = await screen.findByRole("alertdialog");
    for (const slice of [
      "тренування",
      "заміри",
      "щоденник",
      "травми",
      "шаблони",
    ]) {
      expect(dialog.textContent).toContain(slice);
    }
  });

  // ─── Режими відновлення і чесний діалог (аудит 2026-10-01, data-06) ─────────

  it("дефолт діалогу — «додати відсутнє»: нічого не видаляє, знімка не робить", async () => {
    const reloadMock = vi.fn();
    vi.stubGlobal("location", { reload: reloadMock });
    render(<HubBackupPanel />);
    await selectValidBackupFile();

    const dialog = screen.getByRole("alertdialog");
    expect(dialog.textContent).toContain("Додати дані з файлу?");
    expect(dialog.textContent).toContain("Нічого не видаляю");
    expect(dialog.textContent).not.toContain("видалиться");
    expect(
      screen.getByRole("radio", { name: /Додати відсутнє/ }),
    ).toHaveAttribute("aria-checked", "true");

    fireEvent.click(screen.getByRole("button", { name: "Додати відсутнє" }));
    await waitFor(() => expect(applyPayloadMock).toHaveBeenCalledTimes(1));
    expect(applyPayloadMock).toHaveBeenCalledWith(FULL_BACKUP_PAYLOAD, {
      mode: "merge",
    });
    // Знімок потрібен лише перед заміною.
    expect(downloadJsonMock).not.toHaveBeenCalled();
  });

  it("режим «замінити»: чесний текст про акаунт і всі пристрої для залогіненого", async () => {
    authState.value = { user: { id: "u1" } };
    render(<HubBackupPanel />);
    await selectValidBackupFile();

    fireEvent.click(screen.getByRole("radio", { name: /Замінити даними/ }));

    const dialog = screen.getByRole("alertdialog");
    expect(dialog.textContent).toContain("Замінити дані з файлу?");
    expect(dialog.textContent).toContain("видалиться на сервері");
    expect(dialog.textContent).toContain("на всіх твоїх пристроях");
    expect(dialog.textContent).toContain("збережу файл із поточними даними");
    expect(screen.getByRole("button", { name: "Замінити дані" })).toBeTruthy();
  });

  it("режим «замінити» для анонімного: без згадки сервера", async () => {
    render(<HubBackupPanel />);
    await selectValidBackupFile();
    fireEvent.click(screen.getByRole("radio", { name: /Замінити даними/ }));

    const dialog = screen.getByRole("alertdialog");
    expect(dialog.textContent).toContain("видалиться на цьому пристрої");
    expect(dialog.textContent).not.toContain("на сервері");
  });

  it("заміна спершу зберігає знімок, і лише потім викликає apply з mode: replace", async () => {
    const reloadMock = vi.fn();
    vi.stubGlobal("location", { reload: reloadMock });
    render(<HubBackupPanel />);
    await selectValidBackupFile();
    fireEvent.click(screen.getByRole("radio", { name: /Замінити даними/ }));
    fireEvent.click(screen.getByRole("button", { name: "Замінити дані" }));

    await waitFor(() => expect(applyPayloadMock).toHaveBeenCalledTimes(1));
    expect(downloadJsonMock).toHaveBeenCalledWith(
      expect.stringMatching(
        /^hub-backup-before-replace-\d{4}-\d{2}-\d{2}\.json$/,
      ),
      { kind: "hub-backup", schemaVersion: 1 },
    );
    const downloadOrder = downloadJsonMock.mock.invocationCallOrder[0] ?? 0;
    const applyOrder = applyPayloadMock.mock.invocationCallOrder[0] ?? 0;
    expect(downloadOrder).toBeLessThan(applyOrder);
    expect(applyPayloadMock).toHaveBeenCalledWith(FULL_BACKUP_PAYLOAD, {
      mode: "replace",
    });
  });

  it("заміна не починається, якщо знімок не збережено", async () => {
    const reloadMock = vi.fn();
    vi.stubGlobal("location", { reload: reloadMock });
    downloadJsonMock.mockRejectedValueOnce(
      new Error("Не вдалось зберегти файл"),
    );
    render(<HubBackupPanel />);
    await selectValidBackupFile();
    fireEvent.click(screen.getByRole("radio", { name: /Замінити даними/ }));
    fireEvent.click(screen.getByRole("button", { name: "Замінити дані" }));

    await waitFor(() =>
      expect(toastErrorMock).toHaveBeenCalledWith(
        "Не вдалось зберегти файл",
        undefined,
        expect.anything(),
      ),
    );
    expect(applyPayloadMock).not.toHaveBeenCalled();
    expect(reloadMock).not.toHaveBeenCalled();
  });

  it("новий вибір файлу скидає режим на «додати»", async () => {
    render(<HubBackupPanel />);
    await selectValidBackupFile();
    fireEvent.click(screen.getByRole("radio", { name: /Замінити даними/ }));
    const cancelButtons = screen.getAllByRole("button", { name: "Скасувати" });
    fireEvent.click(cancelButtons[cancelButtons.length - 1] as HTMLElement);

    await selectValidBackupFile();
    expect(
      screen.getByRole("radio", { name: /Додати відсутнє/ }),
    ).toHaveAttribute("aria-checked", "true");
  });

  // ─── data-07: reload не має обривати чергу outbox ───────────────────────────

  it("reload чекає чекпоінт outbox: доки рядок не ліг, сторінка не перезавантажується", async () => {
    const reloadMock = vi.fn();
    const replace = vi.fn();
    const href = "https://example.org/?tab=settings&group=advanced";
    vi.stubGlobal("location", { reload: reloadMock, replace, href });
    // Імітуємо хвіст fire-and-forget черги адаптера, поставлений під час apply.
    let releaseOutbox!: () => void;
    applyPayloadMock.mockImplementationOnce(async () => {
      trackOutboxWrite(
        new Promise<void>((resolve) => {
          releaseOutbox = resolve;
        }),
      );
    });

    render(<HubBackupPanel />);
    await selectValidBackupFile();
    fireEvent.click(screen.getByRole("button", { name: "Додати відсутнє" }));

    await waitFor(() => expect(applyPayloadMock).toHaveBeenCalledTimes(1));
    // apply уже завершився, а outbox ще ні: reload заборонений.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(reloadMock).not.toHaveBeenCalled();

    const leave = () =>
      window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    const allowedDuringWrite = leave();
    await act(async () => {
      releaseOutbox();
    });
    expect(allowedDuringWrite).toBe(false);
    expect(leave()).toBe(true);
    expect(reloadMock).not.toHaveBeenCalled();
    expect(replace).toHaveBeenCalledWith(href);
  });

  it("збій запису в outbox: без reload, людина бачить помилку", async () => {
    const reloadMock = vi.fn();
    vi.stubGlobal("location", { reload: reloadMock });
    applyPayloadMock.mockImplementationOnce(async () => {
      trackOutboxWrite(Promise.reject(new Error("SQLITE_BUSY")));
    });

    render(<HubBackupPanel />);
    await selectValidBackupFile();
    fireEvent.click(screen.getByRole("button", { name: "Додати відсутнє" }));

    await waitFor(() =>
      expect(toastErrorMock).toHaveBeenCalledWith(
        expect.stringContaining("не всі стали в чергу синхронізації"),
        undefined,
        expect.anything(),
      ),
    );
    expect(
      window.dispatchEvent(new Event("beforeunload", { cancelable: true })),
    ).toBe(true);
    expect(reloadMock).not.toHaveBeenCalled();
  });

  it("apply кинув (skipped / не записалось): помилка людині, без reload", async () => {
    const reloadMock = vi.fn();
    vi.stubGlobal("location", { reload: reloadMock });
    applyPayloadMock.mockRejectedValueOnce(
      new Error(
        "Не вдалось записати дані Фініка: сховище поки недоступне. Спробуй ще раз.",
      ),
    );

    render(<HubBackupPanel />);
    await selectValidBackupFile();
    fireEvent.click(screen.getByRole("button", { name: "Додати відсутнє" }));

    await waitFor(() =>
      expect(toastErrorMock).toHaveBeenCalledWith(
        expect.stringContaining("Не вдалось записати дані Фініка"),
        undefined,
        expect.anything(),
      ),
    );
    expect(reloadMock).not.toHaveBeenCalled();
  });

  it("кнопка імпорту заблокована, доки dual-write не готовий, і пояснює чому", () => {
    readyState.value = "loading";
    render(<HubBackupPanel />);

    const importButton = screen.getByRole("button", {
      name: "Відновити з файлу",
    });
    expect((importButton as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole("status").textContent).toContain(
      "Дані ще завантажуються",
    );
  });

  it("коли сховище не відкрилось, пояснює відмову імпорту й лишає експорт доступним", () => {
    readyState.value = "storage";
    const save = vi.fn();
    render(
      <HubBackupPanel>
        <button type="button" onClick={save}>
          Зберегти все
        </button>
      </HubBackupPanel>,
    );

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Сховище браузера не відкрилось",
    );
    expect(
      screen.getByRole("button", { name: "Відновити з файлу" }),
    ).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Зберегти все" }));
    expect(save).toHaveBeenCalledOnce();
  });

  it("відкладає вже вибраний файл, якщо під час підтвердження сховище стало тимчасовим", async () => {
    const { rerender } = render(<HubBackupPanel />);
    await selectBackupFile(FULL_BACKUP_PAYLOAD);
    await screen.findByRole("alertdialog");

    readyState.value = "storage";
    rerender(<HubBackupPanel />);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(applyPayloadMock).not.toHaveBeenCalled();
    expect(downloadJsonMock).not.toHaveBeenCalled();

    readyState.value = null;
    rerender(<HubBackupPanel />);
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    expect(applyPayloadMock).not.toHaveBeenCalled();
  });

  it("не перезавантажує сторінку, якщо сховище стало тимчасовим після запису", async () => {
    const reload = vi.fn();
    vi.stubGlobal("location", { reload });
    applyPayloadMock.mockImplementationOnce(async () => {
      readyState.value = "storage";
      noteActiveSqliteVfs("memory");
    });
    render(<HubBackupPanel />);
    await selectBackupFile(FULL_BACKUP_PAYLOAD);
    await screen.findByRole("alertdialog");
    fireEvent.click(screen.getByRole("button", { name: "Додати відсутнє" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Сховище браузера не відкрилось",
    );
    expect(toastErrorMock).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it("читання диска Рутини не вдалося: кнопка неактивна, текст чесний і з дією, без «скоро»", () => {
    readyState.value = "failed";
    render(<HubBackupPanel />);

    const importButton = screen.getByRole("button", {
      name: "Відновити з файлу",
    });
    expect((importButton as HTMLButtonElement).disabled).toBe(true);
    const text = screen.getByRole("alert").textContent ?? "";
    expect(text).toContain("Не вдалося прочитати локальні дані Рутини");
    expect(text).toContain("Перезавантаж сторінку");
    expect(document.body.textContent).not.toContain("скоро стане доступним");
  });

  it("кнопка імпорту заблокована, доки не відбувся перший pull з акаунта, і пояснює чому", () => {
    readyState.value = "sync";
    render(<HubBackupPanel />);

    const importButton = screen.getByRole("button", {
      name: "Відновити з файлу",
    });
    expect((importButton as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole("status").textContent).toContain(
      "Чекаю на синхронізацію з акаунтом",
    );
  });

  it("кнопка імпорту активна, коли все готове", () => {
    render(<HubBackupPanel />);
    const importButton = screen.getByRole("button", {
      name: "Відновити з файлу",
    });
    expect((importButton as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("показує, коли копію зберігали востаннє", () => {
    render(<HubBackupPanel lastLabel="24 гру 2026, 10:00" />);
    expect(
      screen.getByText("Остання копія: 24 гру 2026, 10:00"),
    ).toBeInTheDocument();
  });
});
