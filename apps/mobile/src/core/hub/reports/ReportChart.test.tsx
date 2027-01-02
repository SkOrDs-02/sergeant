// Status: Active. Mobile report chart interaction and accessible values.
import { fireEvent, render, screen } from "@testing-library/react-native";

import { ReportBarChart, ReportDelta } from "./ReportChart";

it("announces each bar's value and toggles its visible tooltip", () => {
  render(
    <ReportBarChart
      data={{ "2026-07-20": 12 }}
      dates={["2026-07-20", "2026-07-21"]}
      colorClass="bg-chart-finyk"
      unit=" ₴"
      maxValue={25}
      todayKey="2026-07-20"
    />,
  );

  const first = screen.getByRole("button", { name: "20.07: 12 ₴" });
  expect(first).not.toBeSelected();
  expect(screen.queryByText("20.07: 12 ₴")).toBeNull();
  fireEvent.press(first);
  expect(first).toBeSelected();
  expect(screen.getByText("20.07: 12 ₴")).toBeTruthy();

  const second = screen.getByRole("button", { name: "21.07: 0 ₴" });
  fireEvent.press(second);
  expect(first).not.toBeSelected();
  expect(second).toBeSelected();
  expect(screen.getByText("21.07: 0 ₴")).toBeTruthy();
  fireEvent.press(second);
  expect(screen.queryByText("21.07: 0 ₴")).toBeNull();
});

it("clears the visible selection when the selected day leaves the range", () => {
  const { rerender } = render(
    <ReportBarChart
      data={{ "2026-07-01": 5 }}
      dates={["2026-07-01"]}
      colorClass="bg-chart-fizruk"
    />,
  );
  fireEvent.press(screen.getByRole("button", { name: "01.07: 5" }));
  expect(screen.getByText("01.07: 5")).toBeTruthy();

  const dates = Array.from(
    { length: 14 },
    (_, index) => `2026-08-${String(index + 1).padStart(2, "0")}`,
  );
  rerender(
    <ReportBarChart
      data={{ "2026-08-01": 3 }}
      dates={dates}
      colorClass="bg-chart-fizruk"
    />,
  );
  expect(screen.queryByText("01.07: 5")).toBeNull();
  expect(screen.getByText("1")).toBeTruthy();
  expect(screen.queryByText("2")).toBeNull();
  expect(screen.getByText("14")).toBeTruthy();
});

it("shows the empty state when a period has no positive bars", () => {
  render(
    <ReportBarChart
      data={{}}
      dates={["2026-07-20"]}
      colorClass="bg-chart-fizruk"
    />,
  );
  expect(screen.getByText("Немає даних")).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
});

it("shows the signed decrease and omits a delta when both periods are empty", () => {
  const { rerender } = render(<ReportDelta cur={1} prev={2} />);
  expect(screen.getByText("-50%")).toBeTruthy();
  rerender(<ReportDelta cur={0} prev={0} />);
  expect(screen.toJSON()).toBeNull();
});
