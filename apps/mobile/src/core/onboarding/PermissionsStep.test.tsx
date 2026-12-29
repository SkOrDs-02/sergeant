/** Status: Active. Дозволи ОС та завершення мобільного онбордингу. */
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { useCameraPermissions } from "expo-camera";
import * as Notifications from "expo-notifications";

import { PermissionsStep } from "./PermissionsStep";

jest.mock("expo-notifications", () => ({
  getPermissionsAsync: jest.fn(),
  requestPermissionsAsync: jest.fn(),
  IosAuthorizationStatus: { PROVISIONAL: 3 },
  IosAlertStyle: { NONE: 0 },
}));

jest.mock("expo-camera", () => ({ useCameraPermissions: jest.fn() }));

const getPush = jest.mocked(Notifications.getPermissionsAsync);
const requestPush = jest.mocked(Notifications.requestPermissionsAsync);
const requestCamera = jest.fn<
  ReturnType<ReturnType<typeof useCameraPermissions>[1]>,
  []
>();

type PushPermission = Awaited<ReturnType<typeof getPush>>;

const notRequested: PushPermission = {
  status: "undetermined" as PushPermission["status"],
  canAskAgain: true,
  granted: false,
  expires: "never",
};
const denied: PushPermission = {
  ...notRequested,
  status: "denied" as PushPermission["status"],
  canAskAgain: false,
};
const granted: PushPermission = {
  ...notRequested,
  status: "granted" as PushPermission["status"],
  granted: true,
};
const provisional: PushPermission = {
  ...notRequested,
  ios: {
    status: Notifications.IosAuthorizationStatus.PROVISIONAL,
    allowsDisplayInNotificationCenter: true,
    allowsDisplayOnLockScreen: false,
    allowsDisplayInCarPlay: false,
    allowsAlert: false,
    allowsBadge: false,
    allowsSound: false,
    alertStyle: Notifications.IosAlertStyle.NONE,
  },
};

beforeEach(() => {
  getPush.mockReset().mockResolvedValue(notRequested);
  requestPush.mockReset().mockResolvedValue(granted);
  requestCamera.mockReset().mockResolvedValue(granted);
  jest
    .mocked(useCameraPermissions)
    .mockReturnValue([null, requestCamera, jest.fn()]);
});

function openPermissions(
  picks: React.ComponentProps<typeof PermissionsStep>["picks"] = ["routine"],
) {
  const callbacks = {
    onPushResult: jest.fn(),
    onCameraResult: jest.fn(),
    onFinish: jest.fn(),
    onBack: jest.fn(),
  };
  render(<PermissionsStep picks={picks} {...callbacks} />);
  return callbacks;
}

async function pressPermission(label: string) {
  await act(async () => {
    fireEvent.press(screen.getByRole("button", { name: label }));
  });
}

it("can finish without prompting and shows camera only for Nutrition", () => {
  const { onFinish, onBack } = openPermissions();
  expect(screen.queryByRole("button", { name: "Камера" })).toBeNull();

  fireEvent.press(screen.getByTestId("onboarding-back-permissions"));
  fireEvent.press(screen.getByTestId("onboarding-finish"));

  expect(onBack).toHaveBeenCalledTimes(1);
  expect(onFinish).toHaveBeenCalledTimes(1);
  expect(getPush).not.toHaveBeenCalled();
  expect(requestCamera).not.toHaveBeenCalled();
});

it.each([
  ["full", granted],
  ["provisional", provisional],
] as const)(
  "recognizes an existing %s notification permission without reprompting",
  async (_, permission) => {
    getPush.mockResolvedValue(permission);
    const { onPushResult } = openPermissions();

    await pressPermission("Нагадування");

    expect(screen.getByText("Дозволено")).toBeTruthy();
    expect(onPushResult).toHaveBeenCalledTimes(1);
    expect(onPushResult).toHaveBeenCalledWith("granted");
    expect(requestPush).not.toHaveBeenCalled();
  },
);

it("keeps Finish available when the OS will no longer prompt for notifications", async () => {
  getPush.mockResolvedValue(denied);
  const { onPushResult, onFinish } = openPermissions();

  await pressPermission("Нагадування");
  expect(
    screen.getByText("Можна увімкнути пізніше в налаштуваннях"),
  ).toBeTruthy();
  fireEvent.press(screen.getByTestId("onboarding-finish"));

  expect(requestPush).not.toHaveBeenCalled();
  expect(onPushResult).toHaveBeenCalledTimes(1);
  expect(onPushResult).toHaveBeenCalledWith("denied");
  expect(onFinish).toHaveBeenCalledTimes(1);
  expect(
    screen.getByRole("button", { name: "Нагадування", disabled: true }),
  ).toBeTruthy();
});

it.each([
  ["grant", granted, "granted"],
  ["provisional grant", provisional, "granted"],
  ["decline", denied, "denied"],
] as const)(
  "reports the notification dialog's %s",
  async (_, permission, result) => {
    requestPush.mockResolvedValue(permission);
    const { onPushResult } = openPermissions();

    await pressPermission("Нагадування");

    expect(requestPush).toHaveBeenCalledTimes(1);
    expect(onPushResult).toHaveBeenCalledTimes(1);
    expect(onPushResult).toHaveBeenCalledWith(result);
    expect(
      screen.getByRole("button", { name: "Нагадування", disabled: true }),
    ).toBeTruthy();
  },
);

it("reports a rejected notification request and can still finish", async () => {
  requestPush.mockRejectedValue(new Error("OS dialog unavailable"));
  const { onPushResult, onFinish } = openPermissions();

  await pressPermission("Нагадування");
  fireEvent.press(screen.getByTestId("onboarding-finish"));

  expect(onPushResult).toHaveBeenCalledTimes(1);
  expect(onPushResult).toHaveBeenCalledWith("denied");
  expect(onFinish).toHaveBeenCalledTimes(1);
});

it("only requests a notification permission once for taps before the OS reply", async () => {
  const { onPushResult } = openPermissions();

  await act(async () => {
    const reminders = screen.getByRole("button", { name: "Нагадування" });
    fireEvent.press(reminders);
    fireEvent.press(reminders);
  });

  expect(requestPush).toHaveBeenCalledTimes(1);
  expect(onPushResult).toHaveBeenCalledTimes(1);
  expect(onPushResult).toHaveBeenCalledWith("granted");
});

it("only requests a camera permission once for taps before the OS reply", async () => {
  const { onCameraResult } = openPermissions(["nutrition"]);

  await act(async () => {
    const camera = screen.getByRole("button", { name: "Камера" });
    fireEvent.press(camera);
    fireEvent.press(camera);
  });

  expect(requestCamera).toHaveBeenCalledTimes(1);
  expect(onCameraResult).toHaveBeenCalledTimes(1);
  expect(onCameraResult).toHaveBeenCalledWith("granted");
});

it.each([
  ["grant", granted, "granted"],
  ["decline", denied, "denied"],
  ["failure", new Error("Camera permission unavailable"), "denied"],
] as const)(
  "handles a camera %s from Nutrition onboarding",
  async (_, permission, result) => {
    if (permission instanceof Error)
      requestCamera.mockRejectedValue(permission);
    else requestCamera.mockResolvedValue(permission);
    const { onCameraResult, onPushResult } = openPermissions(["nutrition"]);

    await pressPermission("Камера");

    expect(requestCamera).toHaveBeenCalledTimes(1);
    expect(onCameraResult).toHaveBeenCalledTimes(1);
    expect(onCameraResult).toHaveBeenCalledWith(result);
    expect(onPushResult).not.toHaveBeenCalled();
    expect(getPush).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: "Камера", disabled: true }),
    ).toBeTruthy();
  },
);
