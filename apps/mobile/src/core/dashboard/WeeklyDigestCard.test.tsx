/** Status: Active */
import { fireEvent, render } from "@testing-library/react-native";
import { STORAGE_KEYS } from "@sergeant/shared";

import { _getMMKVInstance } from "@/lib/storage";

import { WeeklyDigestCard } from "./WeeklyDigestCard";
import { useWeeklyDigest } from "./useWeeklyDigest";
import { loadDigest } from "./weeklyDigestStorage";

jest.mock("./useWeeklyDigest", () => ({ useWeeklyDigest: jest.fn() }));

const mockUseWeeklyDigest = jest.mocked(useWeeklyDigest);
const generate = jest.fn().mockResolvedValue(null);
const weekKey = "2026-12-21";
const onClose = jest.fn();
const defaultDigest = {
  digest: null,
  loading: false,
  error: null,
  weekKey,
  weekRange: "21–27 грудня",
  generate,
  isCurrentWeek: true,
};

function cacheDigest(record: unknown) {
  _getMMKVInstance().set(
    STORAGE_KEYS.WEEKLY_DIGEST_PREFIX + weekKey,
    JSON.stringify(record),
  );
  mockUseWeeklyDigest.mockReturnValue({
    ...defaultDigest,
    digest: loadDigest(weekKey),
  });
}

describe("WeeklyDigestCard", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    _getMMKVInstance().clearAll();
    mockUseWeeklyDigest.mockReturnValue(defaultDigest);
  });

  afterEach(() => _getMMKVInstance().clearAll());

  it("відкриває кеш зі змішаними рекомендаціями та зберігає чинний текст", () => {
    cacheDigest({
      generatedAt: "broken",
      finyk: { summary: "Витрати за тиждень" },
      overallRecommendations: [
        "План на тиждень",
        { text: "старий формат" },
        null,
        "",
      ],
    });

    const { getByText, getAllByText, queryByText } = render(
      <WeeklyDigestCard open weekKey={weekKey} onClose={onClose} />,
    );

    expect(getByText("Витрати за тиждень")).toBeTruthy();
    expect(getByText("★ План на тиждень")).toBeTruthy();
    expect(getAllByText(/★/)).toHaveLength(1);
    expect(queryByText(/Згенеровано/)).toBeNull();
  });

  it("приховує заголовок, коли мітка дати у стані дайджесту невалідна", () => {
    mockUseWeeklyDigest.mockReturnValue({
      ...defaultDigest,
      digest: { generatedAt: "broken" },
    });
    const { queryByText } = render(
      <WeeklyDigestCard open weekKey={weekKey} onClose={onClose} />,
    );
    expect(queryByText(/Згенеровано/)).toBeNull();
  });

  it("показує наявні модулі часткового звіту та не пропонує генерацію", () => {
    const generatedAt = Date.parse("2026-12-22T12:00:00.000Z");
    cacheDigest({
      generatedAt,
      finyk: {
        summary: "Витрати зменшилися",
        comment: "Найменше витрат у вівторок",
        recommendations: ["Перевірити підписки"],
      },
      routine: { summary: "П'ять відміток" },
    });
    const { getByText, queryByText } = render(
      <WeeklyDigestCard open weekKey={weekKey} onClose={onClose} />,
    );

    expect(getByText("Фінанси")).toBeTruthy();
    expect(getByText("Витрати зменшилися")).toBeTruthy();
    expect(getByText("Найменше витрат у вівторок")).toBeTruthy();
    expect(getByText("→ Перевірити підписки")).toBeTruthy();
    expect(getByText("Звички")).toBeTruthy();
    expect(getByText("П'ять відміток")).toBeTruthy();
    expect(
      getByText(
        "Згенеровано " +
          new Date(generatedAt).toLocaleDateString("uk-UA", {
            day: "numeric",
            month: "long",
          }),
      ),
    ).toBeTruthy();
    expect(queryByText("Харчування")).toBeNull();
    expect(queryByText("Тренування")).toBeNull();
    expect(queryByText("Згенерувати звіт")).toBeNull();
  });

  it("пояснює відсутність минулого звіту і не генерує його", () => {
    mockUseWeeklyDigest.mockReturnValue({
      ...defaultDigest,
      isCurrentWeek: false,
    });
    const { getByText, queryByText } = render(
      <WeeklyDigestCard open weekKey="2026-12-14" onClose={onClose} />,
    );

    expect(getByText("Тиждень 2026-12-14")).toBeTruthy();
    expect(getByText("За цей тиждень звіт у кеші не знайдено.")).toBeTruthy();
    expect(queryByText("Згенерувати звіт")).toBeNull();
    expect(generate).not.toHaveBeenCalled();
  });

  it("повторює поточну генерацію після помилки та ховає повтор під час очікування", () => {
    const error = "Зараз не вдалось згенерувати звіт";
    mockUseWeeklyDigest.mockReturnValue({ ...defaultDigest, error });
    const { getByText, getByTestId, queryByText, rerender } = render(
      <WeeklyDigestCard open testID="digest" onClose={onClose} />,
    );

    expect(getByText(error)).toBeTruthy();
    fireEvent.press(getByText("Спробувати знову"));
    expect(generate).toHaveBeenCalledTimes(1);

    mockUseWeeklyDigest.mockReturnValue({
      ...defaultDigest,
      error,
      loading: true,
    });
    rerender(
      <WeeklyDigestCard
        open
        testID="digest"
        weekKey={weekKey}
        onClose={onClose}
      />,
    );
    expect(getByText("Генерую звіт…")).toBeTruthy();
    expect(queryByText(error)).toBeNull();
    expect(queryByText("Спробувати знову")).toBeNull();
    fireEvent.press(getByTestId("digest-close"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
