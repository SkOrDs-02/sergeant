// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter, useLocation, useNavigationType } from "react-router-dom";
import { ToastProvider, useToast } from "@shared/hooks/useToast";
import { expandAllCollapsedSections } from "../../test/helpers/collapsibleSection";
import { messages } from "@shared/i18n/uk";
import { meApi } from "@shared/api";

// ── Mocks ────────────────────────────────────────────────────

const updateUserMock =
  vi.fn<
    (d: unknown) => Promise<{ error: null } | { error: { message: string } }>
  >();
const changePasswordMock = vi.fn<(d: unknown) => Promise<{ error: null }>>();
const listSessionsMock = vi.fn<() => Promise<{ data: unknown[] }>>();
const revokeSessionMock = vi.fn<(d: unknown) => Promise<{ error: null }>>();
// DangerZoneSection тепер видаляє акаунт через `DELETE /api/me`
// (`meApi.deleteAccount`), а не через Better Auth: лише власний роут уміє
// 30-денне вікно на скасування.
//
// `vi.spyOn` замість `vi.mock("@shared/api", …)` (бюджет vi.mock на файл) —
// решта `@shared/api` лишається СПРАВЖНЬОЮ без ризику затерти сусідні
// api-групи, якими користується решта профілю.
const deleteAccountMock = vi.spyOn(meApi, "deleteAccount");
const signOutMock = vi.fn<() => Promise<void>>();
const sendVerificationEmailMock =
  vi.fn<(d: unknown) => Promise<{ error: null }>>();
const changeEmailMock = vi.fn<(d: unknown) => Promise<{ error: null }>>();

updateUserMock.mockResolvedValue({ error: null });
changePasswordMock.mockResolvedValue({ error: null });
listSessionsMock.mockResolvedValue({ data: [] });
revokeSessionMock.mockResolvedValue({ error: null });
deleteAccountMock.mockResolvedValue({
  ok: true,
  deletedAt: "2026-09-20T10:00:00.000Z",
  scheduledPurgeAt: "2026-10-20T10:00:00.000Z",
});
signOutMock.mockResolvedValue(undefined);
sendVerificationEmailMock.mockResolvedValue({ error: null });
changeEmailMock.mockResolvedValue({ error: null });

vi.mock("../auth/authClient.js", () => ({
  updateUser: (data: unknown) => updateUserMock(data),
  changePassword: (data: unknown) => changePasswordMock(data),
  listSessions: () => listSessionsMock(),
  revokeSession: (data: unknown) => revokeSessionMock(data),
  signOut: () => signOutMock(),
  sendVerificationEmail: (data: unknown) => sendVerificationEmailMock(data),
  changeEmail: (data: unknown) => changeEmailMock(data),
}));

const useOnlineStatusMock = vi.fn(() => true);
vi.mock("@shared/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => useOnlineStatusMock(),
}));

const mockUser = {
  id: "u-1",
  email: "test@example.com",
  name: "Тест",
  image: null as string | null,
  emailVerified: true,
  createdAt: "2026-01-15T08:30:00.000Z" as string | null,
};
const refreshMock = vi.fn(async () => undefined);
const logoutMock = vi.fn(async (_options?: unknown) => true);

const mockAuthValue = {
  user: mockUser,
  logout: logoutMock,
  refresh: refreshMock,
  isLoading: false,
  status: "authenticated" as const,
};
vi.mock("../auth/AuthContext.jsx", () => ({
  useAuth: () => mockAuthValue,
  // `BiometricsSection` → `useBiometrics` reads the non-throwing variant
  // (see `useBiometrics.ts`); mirror the same authenticated value here so
  // this suite still exercises the "signed in" write-through branch.
  useAuthOptional: () => mockAuthValue,
}));

// Огляд 2026-09-04: серверна памʼять і PIN-блокування рендеряться в
// Профілі, але тягнуть React Query і AppLockProvider — власні тести в
// `AiMemorySection.test.tsx` / `security/AppLockSettings.test.tsx`.
vi.mock("./AiMemorySection", () => ({
  AiMemorySection: () => <div data-testid="ai-memory-section" />,
}));
vi.mock("../security/AppLockSettings", () => ({
  AppLockSettings: () => <div data-testid="app-lock-settings" />,
}));

import { ProfilePage } from "./ProfilePage";

// Замість моків `useNavigate` і `useToast` (vi.mock-кап 5 на файл) —
// справжні `MemoryRouter` + `ToastProvider` і зонд, що виводить у DOM
// поточний шлях, тип навігації (REPLACE для `navigate(..., { replace })`)
// та живі тости з їхніми action-кнопками.
function Probe() {
  const location = useLocation();
  const navigationType = useNavigationType();
  const { toasts } = useToast();
  return (
    <div
      data-testid="probe"
      data-path={location.pathname}
      data-nav={navigationType}
    >
      {toasts.map((t) => (
        <div key={t.id} data-testid={`toast-${t.type}`}>
          {t.msg}
          {t.action ? <span>{t.action.label}</span> : null}
        </div>
      ))}
    </div>
  );
}

/** Розгортає картку ідентичності: фото, імʼя й email живуть усередині. */
function openIdentity() {
  fireEvent.click(
    document.querySelector("[aria-controls='profile-identity-fields']")!,
  );
}

function renderPage(initialEntry = "/", scrollContainer?: HTMLElement) {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <ToastProvider>
        <ProfilePage {...(scrollContainer ? { scrollContainer } : {})} />
        <Probe />
      </ToastProvider>
    </MemoryRouter>,
  );
}

async function expectRedirectedToSignIn() {
  // `waitFor`, а не синхронна перевірка: тост і `navigate()` стоять поруч
  // у `handleLogout`, але React 18 батчить оновлення — поява тосту НЕ
  // означає, що зонд уже перемалювався з новим шляхом. Синхронний варіант
  // читав старий `/` і падав рівно тому, що встигав першим.
  await waitFor(() => {
    const probe = screen.getByTestId("probe");
    expect(probe).toHaveAttribute("data-path", "/sign-in");
    expect(probe).toHaveAttribute("data-nav", "REPLACE");
  });
}

// ── Tests ────────────────────────────────────────────────────

describe("ProfilePage", () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
    localStorage.clear();
    updateUserMock.mockResolvedValue({ error: null });
    changePasswordMock.mockResolvedValue({ error: null });
    listSessionsMock.mockResolvedValue({ data: [] });
    revokeSessionMock.mockResolvedValue({ error: null });
    deleteAccountMock.mockResolvedValue({
      ok: true,
      deletedAt: "2026-09-20T10:00:00.000Z",
      scheduledPurgeAt: "2026-10-20T10:00:00.000Z",
    });
    signOutMock.mockResolvedValue(undefined);
    sendVerificationEmailMock.mockResolvedValue({ error: null });
    changeEmailMock.mockResolvedValue({ error: null });
    useOnlineStatusMock.mockReturnValue(true);
    mockUser.image = null;
    mockUser.name = "Тест";
    mockUser.emailVerified = true;
  });

  it.each([
    ["memory", "Памʼять", "sergeant.profile.memory.open"],
    ["account-deletion", "Видалення акаунта", "sergeant.profile.danger.open"],
  ])(
    "відкриває ціль %s попри збережений закритий стан і прокручує лише контейнер",
    async (target, title, storageKey) => {
      localStorage.setItem(storageKey, "false");
      const host = document.createElement("div");
      host.scrollTop = 50;
      host.scrollTo = vi.fn();
      const viewportScroll = vi.spyOn(window, "scrollTo");
      renderPage(`/?tab=profile#profile-${target}`, host);
      const toggle = await screen.findByRole("button", {
        name: new RegExp(title),
      });
      await waitFor(() =>
        expect(toggle).toHaveAttribute("aria-expanded", "true"),
      );
      fireEvent.transitionEnd(toggle.nextElementSibling!);
      expect(host.scrollTo).toHaveBeenCalledWith({
        top: 34,
        behavior: expect.any(String),
      });
      expect(viewportScroll).not.toHaveBeenCalled();
      expect(localStorage.getItem(storageKey)).toBe("true");
      expect(toggle.closest("section")).toHaveFocus();
      viewportScroll.mockRestore();
    },
  );

  describe("rendering", () => {
    it("exposes an sr-only page heading for screen readers", () => {
      renderPage();
      expect(
        screen.getByRole("heading", { level: 1, name: "Профіль" }),
      ).toHaveClass("sr-only");
    });

    it("shows user name and email", () => {
      renderPage();
      expect(screen.getByText("Тест")).toBeInTheDocument();
      const emails = screen.getAllByText("test@example.com");
      expect(emails.length).toBeGreaterThanOrEqual(1);
    });

    it("статус пошти текстом: підтверджено", () => {
      renderPage();
      expect(screen.getByText("Пошту підтверджено")).toBeInTheDocument();
    });

    it("статус пошти текстом: не підтверджено", () => {
      mockUser.emailVerified = false;
      renderPage();
      expect(screen.getByText(/Email не підтверджено/)).toBeInTheDocument();
      expect(screen.queryByText("Пошту підтверджено")).not.toBeInTheDocument();
    });

    it("shows initial letter when no avatar image", () => {
      renderPage();
      openIdentity();
      expect(screen.getByText("Т")).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Додати фото" }),
      ).toBeInTheDocument();
    });

    it("shows avatar image when user.image is set", () => {
      mockUser.image = "data:image/webp;base64,abc";
      const { container } = renderPage();
      const img = container.querySelector("img");
      expect(img).toBeTruthy();
      expect(img!.getAttribute("src")).toBe("data:image/webp;base64,abc");
    });

    it("shows remove photo link when avatar is set", () => {
      mockUser.image = "data:image/webp;base64,abc";
      renderPage();
      openIdentity();
      const links = screen.getAllByText("Видалити фото");
      expect(links.length).toBeGreaterThanOrEqual(1);
    });

    it("hides remove photo link when no avatar", () => {
      renderPage();
      openIdentity();
      expect(screen.queryByText("Видалити фото")).not.toBeInTheDocument();
    });

    it("shows email verification banner when emailVerified is false", () => {
      mockUser.emailVerified = false;
      renderPage();
      // Banner copy uses the canonical informal second-person suffix
      // "перевір свою поштову скриньку"; the action button was renamed
      // from "Надіслати лист" to "Надіслати". Match the prefix via regex.
      expect(screen.getByText(/Email не підтверджено/)).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Надіслати" }),
      ).toBeInTheDocument();
    });

    it("hides email verification banner when emailVerified is true", () => {
      renderPage();
      expect(
        screen.queryByText(/Email не підтверджено/),
      ).not.toBeInTheDocument();
    });

    it("shows avatar removal confirm when clicking remove photo", () => {
      mockUser.image = "data:image/webp;base64,abc";
      renderPage();
      openIdentity();
      const links = screen.getAllByText("Видалити фото");
      fireEvent.click(links[0]!);
      // Confirm prompt copy changed in #1067 from "Видалити?" to
      // "Видалити фото?".
      expect(screen.getByText("Видалити фото?")).toBeInTheDocument();
    });

    it("shows change email button", () => {
      renderPage();
      openIdentity();
      expect(
        screen.getByRole("button", { name: "Змінити" }),
      ).toBeInTheDocument();
    });
  });

  describe("offline UX", () => {
    it("shows offline warning banner when offline", () => {
      useOnlineStatusMock.mockReturnValue(false);
      renderPage();
      expect(
        screen.getByText(
          "Немає мережі. Профіль можна буде редагувати, щойно вона зʼявиться.",
        ),
      ).toBeInTheDocument();
    });

    it("hides offline warning banner when online", () => {
      useOnlineStatusMock.mockReturnValue(true);
      renderPage();
      expect(
        screen.queryByText(
          "Немає мережі. Профіль можна буде редагувати, щойно вона зʼявиться.",
        ),
      ).not.toBeInTheDocument();
    });

    it("disables the name field when offline", () => {
      useOnlineStatusMock.mockReturnValue(false);
      renderPage();
      openIdentity();
      expect(screen.getByLabelText("Імʼя")).toBeDisabled();
    });

    it("disables change password button when offline", () => {
      useOnlineStatusMock.mockReturnValue(false);
      const { container } = renderPage();
      // «Пароль» — один із пʼяти `CollapsibleSection`, згорнутих за
      // замовчуванням; L-7 фікс ховає їхній вміст через `inert` +
      // `aria-hidden`, тож кнопку треба спершу розкрити, як зробив би юзер.
      expandAllCollapsedSections(container);
      const changeBtn = screen.getByRole("button", {
        name: "Змінити пароль",
      });
      expect(changeBtn).toBeDisabled();
    });

    it("disables delete account button when offline", () => {
      useOnlineStatusMock.mockReturnValue(false);
      const { container } = renderPage();
      // «Видалення акаунта» згорнута за замовчуванням — див. коментар вище.
      expandAllCollapsedSections(container);
      const deleteBtn = screen.getByRole("button", {
        name: "Видалити акаунт",
      });
      expect(deleteBtn).toBeDisabled();
    });

    it("disables avatar upload button when offline", () => {
      useOnlineStatusMock.mockReturnValue(false);
      renderPage();
      openIdentity();
      expect(
        screen.getByRole("button", { name: "Додати фото" }),
      ).toBeDisabled();
    });

    it("disables email verification button when offline", () => {
      useOnlineStatusMock.mockReturnValue(false);
      mockUser.emailVerified = false;
      renderPage();
      const btn = screen.getByRole("button", { name: "Надіслати" });
      expect(btn).toBeDisabled();
    });

    it("disables change email button when offline", () => {
      useOnlineStatusMock.mockReturnValue(false);
      renderPage();
      openIdentity();
      const btn = screen.getByRole("button", { name: "Змінити" });
      expect(btn).toBeDisabled();
    });
  });

  describe("sessions section", () => {
    it("calls listSessions on mount when online", async () => {
      useOnlineStatusMock.mockReturnValue(true);
      renderPage();
      await waitFor(() => expect(listSessionsMock).toHaveBeenCalled());
    });

    it("does NOT call listSessions when offline", () => {
      useOnlineStatusMock.mockReturnValue(false);
      renderPage();
      expect(listSessionsMock).not.toHaveBeenCalled();
    });

    it("disables refresh button when offline", () => {
      useOnlineStatusMock.mockReturnValue(false);
      const { container } = renderPage();
      // «Активні сесії» згорнута за замовчуванням — див. коментар вище.
      expandAllCollapsedSections(container);
      const refreshBtn = screen.getByRole("button", { name: "Оновити" });
      expect(refreshBtn).toBeDisabled();
    });
  });

  describe("async safety", () => {
    it("resets name save loading and shows error when updateUser throws", async () => {
      updateUserMock.mockRejectedValueOnce(new Error("network"));
      renderPage();
      openIdentity();
      const nameInput = screen.getByLabelText("Імʼя");
      fireEvent.change(nameInput, { target: { value: "Нове імʼя" } });

      const saveBtn = screen.getAllByRole("button", { name: "Зберегти" })[0];
      fireEvent.click(saveBtn!);

      // Помилка форми лишається у формі (`useApiForm.serverError`), а не
      // дублюється тостом — див. коментар у `PersonalInfoSection`.
      await waitFor(() =>
        expect(screen.getByText("Не вдалося оновити імʼя")).toBeInTheDocument(),
      );
      expect(screen.queryByTestId("toast-error")).not.toBeInTheDocument();
      expect(saveBtn).not.toBeDisabled();
    });
  });

  describe("delete account dialog", () => {
    it("uses accessible labels and closes on Escape", () => {
      const { container } = renderPage();
      // «Видалення акаунта» згорнута за замовчуванням — див. коментар вище.
      expandAllCollapsedSections(container);

      fireEvent.click(screen.getByRole("button", { name: "Видалити акаунт" }));

      const dialog = screen.getByRole("dialog", {
        name: "Видалити акаунт?",
      });
      expect(dialog).toHaveAttribute("aria-modal", "true");
      expect(
        within(dialog).getByLabelText("Пароль, якщо входиш паролем"),
      ).toBeInTheDocument();

      fireEvent.keyDown(document, { key: "Escape" });
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  /**
   * Вихід тепер за два кроки: тап по «Вийти» відкриває підтвердження, і лише
   * його кнопка «Вийти» запускає `logout()`. Тести нижче ходять цим самим
   * шляхом, а не смикають `handleLogout` в обхід — інакше вони перевіряли б
   * код, якого користувач не бачить.
   */
  async function tapLogoutAndConfirm() {
    fireEvent.click(screen.getByRole("button", { name: "Вийти" }));
    const gate = await screen.findByRole("alertdialog", {
      name: "Вийти з акаунта?",
    });
    fireEvent.click(within(gate).getByRole("button", { name: "Вийти" }));
  }

  describe("logout", () => {
    it("«Вийти» стоїть у групі «Акаунт», над видаленням", () => {
      renderPage();
      const group = screen
        .getByRole("heading", { name: "Акаунт" })
        .closest("section")!;
      const logoutBtn = within(group).getByRole("button", { name: "Вийти" });
      expect(
        logoutBtn.compareDocumentPosition(
          within(group).getByText("Видалення акаунта"),
        ) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });

    // Звіт власника 2026-09-13: один тап стирав локальну БД, SW-кеші й
    // сесію без жодного кроку назад. Діалог «є незбережені записи» нижче
    // цього не закривав — він спрацьовує лише за недоставленої черги, тож
    // чистий вихід не питав нічого взагалі.
    it("не виходить з першого тапу — спершу питає підтвердження", async () => {
      renderPage();
      fireEvent.click(screen.getByRole("button", { name: "Вийти" }));

      const gate = await screen.findByRole("alertdialog", {
        name: "Вийти з акаунта?",
      });
      expect(logoutMock).not.toHaveBeenCalled();

      fireEvent.click(within(gate).getByRole("button", { name: "Залишитись" }));
      await waitFor(() =>
        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(),
      );
      expect(logoutMock).not.toHaveBeenCalled();
      expect(screen.queryByText("Вихід виконано")).not.toBeInTheDocument();
    });

    // Офлайн вихід не «зворотний із наступним входом»: вхід потребує
    // мережі, якої немає, а локальна копія стирається одразу. Це інша за
    // вагою дія, тож і текст інший.
    it("офлайн попереджає, що ввійти назад не вийде", async () => {
      useOnlineStatusMock.mockReturnValue(false);
      renderPage();
      fireEvent.click(screen.getByRole("button", { name: "Вийти" }));

      const gate = await screen.findByRole("alertdialog", {
        name: "Вийти з акаунта?",
      });
      expect(
        within(gate).getByText(/увійти назад поки не вийде/),
      ).toBeInTheDocument();
    });

    it("calls logout, shows toast and redirects to /sign-in on click", async () => {
      renderPage();
      await tapLogoutAndConfirm();
      await waitFor(() => expect(logoutMock).toHaveBeenCalled());
      await screen.findByText("Вихід виконано");
      // Redirect to the auth surface, not the hub root (browser-QA (a)).
      await expectRedirectedToSignIn();
    });

    it("shows error toast when logout throws", async () => {
      logoutMock.mockRejectedValueOnce(new Error("network"));
      renderPage();
      await tapLogoutAndConfirm();
      const errorToast = await screen.findByTestId("toast-error");
      expect(errorToast).toHaveTextContent("Не вдалося вийти");
      expect(within(errorToast).getByText("Повторити")).toBeInTheDocument();
    });
  });

  // data-19: гейт «є незбережені записи» переїхав із Профілю в сам
  // `AuthContext.logout()` (діалог провайдера), тож Профіль лише реагує на
  // результат: `false` — людина обрала «Залишитись», сесія жива. Сам гейт
  // (діалог, лічильник, дренаж) покриває `AuthContext.test.tsx`.
  describe("logout cancelled from the unsynced-loss prompt", () => {
    it("shows neither the signed-out toast nor a redirect when logout() resolves false", async () => {
      logoutMock.mockResolvedValueOnce(false);
      renderPage();
      await tapLogoutAndConfirm();
      await waitFor(() => expect(logoutMock).toHaveBeenCalledTimes(1));

      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Вийти" }),
        ).not.toBeDisabled(),
      );
      expect(screen.queryByText("Вихід виконано")).not.toBeInTheDocument();
      expect(screen.getByTestId("probe")).toHaveAttribute("data-path", "/");
    });

    it("does not render its own unsynced-loss dialog any more", async () => {
      renderPage();
      await tapLogoutAndConfirm();
      await waitFor(() => expect(logoutMock).toHaveBeenCalled());
      expect(
        screen.queryByRole("alertdialog", { name: "Є незбережені записи" }),
      ).not.toBeInTheDocument();
    });
  });

  // V-4 / V-10 (deep-module-audit 2026-08-08, §5): Профіль приведено до
  // сітки Налаштувань (V-10) і виправлено інверсію заголовків секцій
  // (V-4). Ці тести червоніли на коді ДО фіксу — див. коментарі в
  // `ProfilePage.tsx`/`MemoryBankSection.tsx` (канонічний) для деталей.
  describe("section container and header hierarchy (V-4 / V-10 audit 2026-08-08)", () => {
    it("matches HubSettingsPage's own container shape — no duplicated max-w/px from the hub shell (V-10)", () => {
      const { container } = renderPage();
      const root = container.firstElementChild as HTMLElement;
      // Було: "max-w-lg mx-auto px-5 pb-10 space-y-2 pt-6" — дублювало
      // max-w/px хабової оболонки (`HubMainContent.tsx`) і мало вдвічі
      // щільніший ритм за `gap-4` сусідньої вкладки Налаштувань.
      expect(root.className).not.toContain("max-w-lg");
      expect(root.className).not.toContain("px-5");
      expect(root.className).not.toContain("space-y-2");
      expect(root.className).toContain("gap-4");
    });

    it("does not render a duplicated card-header title inside expanded sections (V-4)", () => {
      const { container } = renderPage();
      expandAllCollapsedSections(container);
      // До фіксу кожен з цих заголовків рендерився ДВІЧІ: раз як
      // зовнішній заголовок `CollapsibleSection`, раз — як внутрішня
      // шапка картки (`COPY.sectionTitle` дослівно збігався з `title`).
      expect(screen.getAllByText("Активні сесії")).toHaveLength(1);
      expect(screen.getAllByText("Біометрія")).toHaveLength(1);
      expect(screen.getAllByText("Пароль")).toHaveLength(1);
      // MemoryBankSection мала близький, а не дослівний дублікат —
      // «Памʼять ШІ» замість «Памʼять» — цей текст мав зникнути повністю.
      expect(screen.queryByText("Памʼять ШІ")).not.toBeInTheDocument();
    });

    it("raises the outer section heading to text-style-label so it is never smaller than its inner card header (V-4)", () => {
      const { container } = renderPage();
      expandAllCollapsedSections(container);
      for (const title of [
        "Активні сесії",
        "Памʼять",
        "Біометрія",
        "Пароль",
        "Видалення акаунта",
      ]) {
        const el = screen.getByText(title);
        expect(el.className).toContain("text-style-label");
        expect(el.className).not.toContain("text-style-caption");
      }
    });

    it("keeps DangerZoneSection's own non-duplicate heading text intact — it is NOT a literal duplicate of the outer title (V-4)", () => {
      const { container } = renderPage();
      expandAllCollapsedSections(container);
      // «Небезпечна зона» — інша інформація, ніж «Видалення акаунта»
      // (застереження про розділ, не назва секції), тож текст лишається:
      // на відміну від чотирьох секцій вище, тут нічого не дублювалось.
      expect(screen.getByText("Небезпечна зона")).toBeInTheDocument();
      expect(screen.getByText("Видалення акаунта")).toBeInTheDocument();
    });

    it("keeps MemoryBankSection's meta info (entry count + storage size) after removing the duplicated title (V-4)", () => {
      localStorage.setItem(
        "hub_user_profile_v1",
        JSON.stringify([
          {
            id: "mem_1",
            fact: "Не їм арахіс",
            category: "allergy",
            createdAt: "2026-01-01T00:00:00Z",
          },
        ]),
      );
      const { container } = renderPage();
      expandAllCollapsedSections(container);
      expect(screen.getByText(/1 запис/)).toBeInTheDocument();
    });
  });

  describe("memory bank", () => {
    it("renders stored profile memory and exposes visible delete action", () => {
      localStorage.setItem(
        "hub_user_profile_v1",
        JSON.stringify([
          {
            id: "mem_1",
            fact: "Не їм арахіс",
            category: "allergy",
            createdAt: "2026-01-01T00:00:00Z",
          },
        ]),
      );

      renderPage();

      expect(screen.getByText("Не їм арахіс")).toBeInTheDocument();
      fireEvent.click(screen.getByLabelText("Видалити: Не їм арахіс"));
      expect(screen.queryByText("Не їм арахіс")).not.toBeInTheDocument();
    });
  });
});

// V-11 (аудит Профілю/Налаштувань, фаза 2 L-8 — 2026-08-09).
//
// Знахідка описувала «два входи в «що ШІ про мене знає» з різними назвами».
// Точніша її форма: ПІДЗАГОЛОВОК профільної секції «Памʼять» був майже
// дослівним ЗАГОЛОВКОМ секції в Конфіденційності — «Що асистент знає про
// тебе» проти «Що ШІ про тебе памʼятає». Тобто це не просто схожі рядки, а
// підпис одного входу, який дорівнює назві іншого; людина, прочитавши
// будь-який, робила висновок, що це те саме місце.
//
// Після дзеркалення фактів у `ai_memories` (фаза 2) стосунок між ними
// інший: Профіль — ДЖЕРЕЛО (те, що людина розповіла сама і може
// редагувати), Конфіденційність — ОБСЯГ (усе, що асистент запамʼятав, із
// чату й модулів теж). Пін нижче не перевіряє конкретний текст (він ще
// мінятиметься), а тримає саме інваріант: підзаголовок одного входу не
// повторює назву іншого.
describe("V-11: два входи в памʼять розрізняються назвами", () => {
  it("підзаголовок секції «Памʼять» не дублює заголовок списку в Конфіденційності", () => {
    renderPage();
    const memoryTrigger = screen.getByText("Памʼять").closest("button");
    expect(memoryTrigger).not.toBeNull();
    const subtitle = memoryTrigger?.textContent ?? "";
    // Позитивний assert ПЕРЕД негативними (CodeRabbit-ревʼю PR #762): самих
    // лише «не містить X» замало — порожній або зовсім сторонній підзаголовок
    // проходив би обидві перевірки, і тест зеленів би на регресі, який
    // просто прибрав текст. Пін на «Твої факти» тримає саме те, що робить
    // фікс: підзаголовок називає ДЖЕРЕЛО фактів.
    expect(subtitle).toContain("Твої факти");
    expect(subtitle).not.toContain(messages.privacy.aiMemory.sectionTitle);
    // І навпаки — щоб фікс не звівся до перестановки слів: підзаголовок
    // мусить називати ДЖЕРЕЛО фактів, а не повторювати «що знає ШІ».
    expect(subtitle).not.toMatch(/знає про тебе|памʼятає про тебе/);
  });
});
