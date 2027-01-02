/** Status: Active */
import { fireEvent, render, screen } from "@testing-library/react-native";
import type { ManualAsset } from "@sergeant/finyk-domain/domain";

import { ManualAssetSheet } from "./ManualAssetSheet";

describe("ManualAssetSheet", () => {
  it.each(["", " \u00a0 "])(
    "не перезаписує наявну суму порожнім вводом %j, але приймає явний нуль",
    (blank) => {
      const asset: ManualAsset = {
        id: "cash-reserve",
        name: "Резерв",
        amount: 1200,
        currency: "UAH",
      };
      const onSubmit = jest.fn();
      const onClose = jest.fn();
      render(
        <ManualAssetSheet
          open
          asset={asset}
          onSubmit={onSubmit}
          onClose={onClose}
          testID="asset"
        />,
      );

      const amount = screen.getByTestId("asset-amount");
      expect(amount.props.value).toBe("1200");
      fireEvent.changeText(amount, blank);
      fireEvent.press(screen.getByTestId("asset-submit"));

      expect(onSubmit).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
      expect(screen.getByText("Вкажи коректну суму активу")).toBeTruthy();

      fireEvent.changeText(amount, "0");
      fireEvent.press(screen.getByTestId("asset-submit"));
      expect(onSubmit).toHaveBeenCalledTimes(1);
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({ id: asset.id, currency: "UAH", amount: 0 }),
      );
      expect(onClose).toHaveBeenCalledTimes(1);
    },
  );
});
