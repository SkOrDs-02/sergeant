import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import { Linking } from "react-native";

import { NutritionBarcodeScanScreen } from "../NutritionBarcodeScanScreen";
import { emitNutritionScanPrefill } from "../../lib/nutritionScanBridge";

const mockBack = jest.fn();
const mockReplace = jest.fn();
const mockLookup = jest.fn();
const mockRequestPermission = jest.fn();
let mockPermission: { granted: boolean; canAskAgain?: boolean } | null = {
  granted: true,
};
let mockParams: { returnTo?: string } = {};
let mockFocused = true;
let mockCameraProps: { onBarcodeScanned?: (event: { data: string }) => void } =
  {};

jest.mock("expo-router", () => ({
  useRouter: () => ({
    back: mockBack,
    replace: mockReplace,
  }),
  useLocalSearchParams: () => mockParams,
  useFocusEffect: (effect: () => void | (() => void)) => {
    const { useEffect } = jest.requireActual<typeof import("react")>("react");
    const focused = mockFocused;
    useEffect(() => (focused ? effect() : undefined), [effect, focused]);
  },
}));

jest.mock("expo-camera", () => ({
  CameraView: (props: {
    onBarcodeScanned?: (event: { data: string }) => void;
  }) => {
    mockCameraProps = props;
    const React = jest.requireActual<typeof import("react")>("react");
    const { View } =
      jest.requireActual<typeof import("react-native")>("react-native");
    return React.createElement(View, { testID: "mock-camera-view" });
  },
  useCameraPermissions: () => [mockPermission, mockRequestPermission],
}));

jest.mock("../../hooks/useBarcodeProductLookup", () => ({
  useBarcodeProductLookup: () => mockLookup,
}));

jest.mock("../../lib/nutritionScanBridge", () => ({
  emitNutritionScanPrefill: jest.fn(),
}));

jest.mock("@sergeant/shared", () => ({
  ...jest.requireActual("@sergeant/shared"),
  hapticSuccess: jest.fn(),
}));

jest.mock("react-native/Libraries/Linking/Linking", () => ({
  openSettings: jest.fn(() => Promise.resolve()),
}));

const mockedOpenSettings = Linking.openSettings as unknown as jest.Mock;
const mockedEmitPrefill = emitNutritionScanPrefill as jest.Mock;

const milkProduct = {
  name: "Milk",
  brand: "Test",
  servingSize: null,
  servingGrams: 250,
  kcal_100g: 100,
  protein_100g: 3,
  fat_100g: 3.5,
  carbs_100g: 5,
  source: "off",
};

describe("NutritionBarcodeScanScreen", () => {
  beforeEach(() => {
    mockBack.mockClear();
    mockReplace.mockClear();
    mockLookup.mockReset();
    mockRequestPermission.mockClear();
    mockedOpenSettings.mockClear();
    mockedEmitPrefill.mockClear();
    mockPermission = { granted: true };
    mockParams = {};
    mockFocused = true;
    mockCameraProps = {};
  });

  it("opens OS settings when camera permission cannot be requested again", () => {
    mockPermission = { granted: false, canAskAgain: false };
    const { getByText } = render(<NutritionBarcodeScanScreen />);

    fireEvent.press(getByText("Відкрити налаштування"));

    expect(mockedOpenSettings).toHaveBeenCalledTimes(1);
  });

  it("looks up a scanned barcode and shows a product preview", async () => {
    mockLookup.mockResolvedValueOnce(milkProduct);
    const { findByText, getByTestId, getByText } = render(
      <NutritionBarcodeScanScreen />,
    );

    expect(getByTestId("mock-camera-view")).toBeTruthy();

    await act(async () => {
      mockCameraProps.onBarcodeScanned?.({ data: "4820001234567" });
    });

    expect(await findByText("Milk Test")).toBeTruthy();
    expect(getByText(/250 ккал/)).toBeTruthy();

    fireEvent.press(getByText("До Харчування"));
    expect(mockReplace).toHaveBeenCalledWith("/(tabs)/nutrition");
  });

  it("retries the same barcode after the lookup cooldown", async () => {
    jest.useFakeTimers();
    try {
      mockLookup.mockResolvedValueOnce(null).mockResolvedValueOnce(milkProduct);
      const { getByText } = render(<NutritionBarcodeScanScreen />);
      const scan = () =>
        act(async () => {
          mockCameraProps.onBarcodeScanned?.({ data: "4820001234567" });
        });

      await scan();
      expect(getByText(/Продукт не знайдено/)).toBeTruthy();

      act(() => jest.advanceTimersByTime(1_999));
      await scan();
      expect(mockLookup).toHaveBeenCalledTimes(1);

      act(() => jest.advanceTimersByTime(1));
      await scan();
      expect(mockLookup).toHaveBeenCalledTimes(2);
      expect(getByText("Milk Test")).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }
  });

  it("emits add-meal prefill and goes back when returnTo=addMeal", async () => {
    mockParams = { returnTo: "addMeal" };
    mockLookup.mockResolvedValueOnce(milkProduct);
    render(<NutritionBarcodeScanScreen />);

    await act(async () => {
      mockCameraProps.onBarcodeScanned?.({ data: "4820001234567" });
    });

    await waitFor(() => {
      expect(mockedEmitPrefill).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "Milk Test",
          kcal: "250",
          barcode: "4820001234567",
        }),
      );
      expect(mockBack).toHaveBeenCalledTimes(1);
    });
  });

  it("runs one lookup for the same camera render and accepts the next scan after it finishes", async () => {
    jest.useFakeTimers();
    try {
      mockParams = { returnTo: "addMeal" };
      let finishFirst!: (product: null) => void;
      mockLookup
        .mockReturnValueOnce(
          new Promise<null>((resolve) => {
            finishFirst = resolve;
          }),
        )
        .mockResolvedValueOnce(milkProduct);
      const { getByText } = render(<NutritionBarcodeScanScreen />);
      const firstCode = "4820001234567";
      const nextCode = "4006381333931";
      const onBarcodeScanned = mockCameraProps.onBarcodeScanned;

      act(() => {
        onBarcodeScanned?.({ data: firstCode });
        onBarcodeScanned?.({ data: nextCode });
      });
      expect(mockLookup.mock.calls).toEqual([[firstCode]]);
      expect(getByText("Шукаю продукт…")).toBeTruthy();

      await act(async () => {
        finishFirst(null);
      });
      expect(getByText(/Продукт не знайдено/)).toBeTruthy();

      await act(async () => {
        mockCameraProps.onBarcodeScanned?.({ data: nextCode });
      });
      expect(mockLookup.mock.calls).toEqual([[firstCode], [nextCode]]);
      expect(mockedEmitPrefill).toHaveBeenCalledTimes(1);
      expect(mockedEmitPrefill).toHaveBeenCalledWith(
        expect.objectContaining({ barcode: nextCode }),
      );
      expect(mockBack).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it.each(["button", "unmount"] as const)(
    "ignores a successful lookup after leaving the scanner via %s",
    async (exit) => {
      mockParams = { returnTo: "addMeal" };
      let resolveLookup!: (product: typeof milkProduct) => void;
      mockLookup.mockReturnValueOnce(
        new Promise<typeof milkProduct>((resolve) => {
          resolveLookup = resolve;
        }),
      );
      const { getByLabelText, getByText, unmount } = render(
        <NutritionBarcodeScanScreen />,
      );

      act(() => {
        mockCameraProps.onBarcodeScanned?.({ data: "4820001234567" });
      });
      expect(getByText("Шукаю продукт…")).toBeTruthy();
      if (exit === "button") {
        fireEvent.press(getByLabelText("Повернутися до Харчування"));
      } else {
        unmount();
      }

      await act(async () => {
        resolveLookup(milkProduct);
      });
      expect(mockedEmitPrefill).not.toHaveBeenCalled();
      expect(mockBack).toHaveBeenCalledTimes(exit === "button" ? 1 : 0);
    },
  );

  it("ignores the previous lookup after blur and leaves a new lookup busy", async () => {
    mockParams = { returnTo: "addMeal" };
    let resolvePrevious!: (product: typeof milkProduct) => void;
    let resolveCurrent!: (product: typeof milkProduct) => void;
    mockLookup
      .mockReturnValueOnce(
        new Promise<typeof milkProduct>((resolve) => {
          resolvePrevious = resolve;
        }),
      )
      .mockReturnValueOnce(
        new Promise<typeof milkProduct>((resolve) => {
          resolveCurrent = resolve;
        }),
      );
    const { getByText, rerender } = render(<NutritionBarcodeScanScreen />);
    const code = "4820001234567";
    const scan = () => {
      act(() => {
        mockCameraProps.onBarcodeScanned?.({ data: code });
      });
    };
    scan();
    expect(getByText("Шукаю продукт…")).toBeTruthy();

    mockFocused = false;
    rerender(<NutritionBarcodeScanScreen />);
    mockFocused = true;
    rerender(<NutritionBarcodeScanScreen />);
    scan();

    await act(async () => {
      resolvePrevious({ ...milkProduct, name: "Old product" });
    });
    expect(mockedEmitPrefill).not.toHaveBeenCalled();
    expect(mockBack).not.toHaveBeenCalled();
    expect(mockLookup.mock.calls).toEqual([[code], [code]]);
    expect(getByText("Шукаю продукт…")).toBeTruthy();

    await act(async () => {
      resolveCurrent(milkProduct);
    });
    expect(mockedEmitPrefill).toHaveBeenCalledTimes(1);
    expect(mockedEmitPrefill).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Milk Test", barcode: code }),
    );
    expect(mockBack).toHaveBeenCalledTimes(1);
  });
});
