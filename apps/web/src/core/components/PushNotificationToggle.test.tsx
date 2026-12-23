/** @vitest-environment jsdom */
/**
 * Branch coverage for `PushNotificationToggle` — supported / denied /
 * subscribed / loading states without exercising the full push stack.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const pushState = {
  supported: true,
  permission: "default" as NotificationPermission,
  subscribed: false,
  loading: false,
  subscribe: vi.fn(async () => {}),
  unsubscribe: vi.fn(async () => {}),
};

vi.mock("@shared/hooks/usePushNotifications", () => ({
  usePushNotifications: () => pushState,
}));

const toastErrorMock = vi.fn();
vi.mock("@shared/hooks/useToast", () => ({
  useToast: () => ({ error: toastErrorMock }),
}));

import { ApiError } from "@sergeant/api-client";
import { PushNotificationToggle } from "./PushNotificationToggle";
import { coreMessages } from "@shared/i18n/uk.core";

const PUSH_SUBSCRIBE_ERROR_COPY = coreMessages.pushSubscribe;

describe("PushNotificationToggle", () => {
  afterEach(() => {
    cleanup();
    pushState.supported = true;
    pushState.permission = "default";
    pushState.subscribed = false;
    pushState.loading = false;
    vi.clearAllMocks();
  });

  it("explains why push is missing instead of hiding the row", () => {
    pushState.supported = false;
    render(<PushNotificationToggle />);

    expect(screen.getByText("Push-сповіщення")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText(/не підтримує сповіщення/i)).toBeTruthy();
  });

  it("tells iOS users to install the app to the home screen", () => {
    pushState.supported = false;
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15",
    );
    render(<PushNotificationToggle />);

    expect(screen.getByText(/на початковий екран/i)).toBeTruthy();
  });

  it("shows blocked copy and disables the switch when permission is denied", () => {
    pushState.permission = "denied";
    render(<PushNotificationToggle />);

    expect(
      screen.getByText("Заблоковано в налаштуваннях браузера"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("switch", { name: "Увімкнути push-сповіщення" }),
    ).toBeDisabled();
  });

  it("calls subscribe when toggled on from the off state", async () => {
    const user = userEvent.setup();
    render(<PushNotificationToggle />);

    await user.click(
      screen.getByRole("switch", { name: "Увімкнути push-сповіщення" }),
    );
    expect(pushState.subscribe).toHaveBeenCalledTimes(1);
    expect(pushState.unsubscribe).not.toHaveBeenCalled();
  });

  it("повідомляє про завершену спробу ввімкнути push", async () => {
    const onEnableSettled = vi.fn();
    const user = userEvent.setup();
    render(<PushNotificationToggle onEnableSettled={onEnableSettled} />);

    await user.click(
      screen.getByRole("switch", { name: "Увімкнути push-сповіщення" }),
    );
    await waitFor(() => expect(onEnableSettled).toHaveBeenCalledTimes(1));
  });

  it("calls unsubscribe when toggled off from the on state", async () => {
    pushState.subscribed = true;
    const user = userEvent.setup();
    render(<PushNotificationToggle />);

    expect(
      screen.getByText("Увімкнено: звички, тренування, бюджет"),
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole("switch", { name: "Вимкнути push-сповіщення" }),
    );
    expect(pushState.unsubscribe).toHaveBeenCalledTimes(1);
  });

  it("disables the switch while loading", () => {
    pushState.loading = true;
    render(<PushNotificationToggle />);
    expect(
      screen.getByRole("switch", { name: "Увімкнути push-сповіщення" }),
    ).toBeDisabled();
  });

  it("shows an error toast with retry when subscribe rejects (ux-33)", async () => {
    pushState.subscribe
      .mockRejectedValueOnce(
        new Error("Registration failed - push service error"),
      )
      .mockResolvedValueOnce(undefined);
    const user = userEvent.setup();
    render(<PushNotificationToggle />);

    await user.click(
      screen.getByRole("switch", { name: "Увімкнути push-сповіщення" }),
    );

    await waitFor(() => expect(toastErrorMock).toHaveBeenCalledTimes(1));
    const [message, , action] = toastErrorMock.mock.calls[0]!;
    expect(message).toBe(PUSH_SUBSCRIBE_ERROR_COPY.browser);
    expect(action).toMatchObject({ label: "Повторити" });

    action.onClick();
    await waitFor(() => expect(pushState.subscribe).toHaveBeenCalledTimes(2));
    expect(toastErrorMock).toHaveBeenCalledTimes(1);
  });

  it("says push is temporarily unavailable when the server answers 503", async () => {
    pushState.subscribe.mockRejectedValueOnce(
      new ApiError({
        kind: "http",
        status: 503,
        message: "Service Unavailable",
        url: "/api/v1/push/vapid-public",
      }),
    );
    const user = userEvent.setup();
    render(<PushNotificationToggle />);

    await user.click(
      screen.getByRole("switch", { name: "Увімкнути push-сповіщення" }),
    );

    await waitFor(() =>
      expect(toastErrorMock).toHaveBeenCalledWith(
        PUSH_SUBSCRIBE_ERROR_COPY.unavailable,
        undefined,
        expect.objectContaining({ label: "Повторити" }),
      ),
    );
  });
});
