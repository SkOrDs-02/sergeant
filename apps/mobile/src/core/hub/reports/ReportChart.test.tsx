// Status: Active
import { fireEvent, render } from "@testing-library/react-native";
import { ReportBarChart, ReportDelta } from "./ReportChart";

describe("ReportBarChart", () => {
  it("називає стовпчики за датою й значенням та позначає вибраний", () => {
    const { getByRole, getByText, queryByRole, queryByText } = render(
      <ReportBarChart
        dates={["2027-01-04", "2027-01-05"]}
        data={{ "2027-01-04": 75 }}
        colorClass="bg-finyk"
        unit=" грн"
      />,
    );

    expect(getByText("Пн")).toBeOnTheScreen();
    expect(getByRole("button", { name: "05.01: 0 грн" })).toBeOnTheScreen();
    fireEvent.press(getByRole("button", { name: "04.01: 75 грн" }));

    expect(
      getByRole("button", { name: "04.01: 75 грн", selected: true }),
    ).toBeOnTheScreen();
    expect(getByText("04.01: 75 грн")).toBeOnTheScreen();

    fireEvent.press(
      getByRole("button", { name: "04.01: 75 грн", selected: true }),
    );
    expect(queryByRole("button", { selected: true })).toBeNull();
    expect(queryByText("04.01: 75 грн")).toBeNull();
  });

  it("показує порожній стан, коли у вибраному періоді лише нулі", () => {
    const { getByText, queryAllByRole } = render(
      <ReportBarChart
        dates={["2027-01-04", "2027-01-05"]}
        data={{ "2027-01-04": 0, "2026-12-28": 75 }}
        colorClass="bg-finyk"
      />,
    );

    expect(getByText("Немає даних")).toBeOnTheScreen();
    expect(queryAllByRole("button")).toHaveLength(0);
  });

  it.each([10, 31])(
    "показує перший і останній день періоду з %i днів",
    (count) => {
      const dates = Array.from(
        { length: count },
        (_, index) => `2027-01-${String(index + 1).padStart(2, "0")}`,
      );
      const { getByText, queryByText } = render(
        <ReportBarChart
          dates={dates}
          data={{ "2027-01-01": 4 }}
          colorClass="bg-finyk"
        />,
      );

      expect(getByText("1")).toBeOnTheScreen();
      expect(getByText(String(count))).toBeOnTheScreen();
      expect(queryByText("2")).toBeNull();
    },
  );
});

describe("ReportDelta", () => {
  it.each([
    { cur: 15, prev: 10, label: "+50%" },
    { cur: 5, prev: 10, label: "-50%" },
    { cur: 8, prev: 8, label: "+0%" },
    { cur: 8, prev: 0, label: "—" },
  ])("показує $label для значень $prev і $cur", ({ cur, prev, label }) => {
    const { getByText } = render(<ReportDelta cur={cur} prev={prev} />);
    expect(getByText(label)).toBeOnTheScreen();
  });

  it("не показує зміну, коли обидва значення нульові", () => {
    const { toJSON } = render(<ReportDelta cur={0} prev={0} />);
    expect(toJSON()).toBeNull();
  });
});
