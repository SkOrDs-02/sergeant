/**
 * Photo-аналіз error-handling tests для мобільного `AddMealSheet`
 * (web parity з `usePhotoAnalysis` + `nutritionErrors.ts`).
 *
 * Покриває статус-специфічні повідомлення з `formatPhotoApiError`:
 *  - 402/429 → «Перевищено AI-квоту»;
 *  - network (kind='network') → «Немає звʼязку»;
 *  - 413 → «Занадто велике фото»;
 *  - валідна 200-відповідь → форма заповнюється, перехід на крок «fill».
 *
 * Picker замокано напряму (`pickResizeAndReadBase64Jpeg`) — native expo
 * залежності (camera/gallery/permissions) не потрібні для перевірки
 * мережевого error-флоу. API-клієнт інжектиться через той самий
 * fetch-responder патерн, що й у `Shopping.generate.test.tsx`.
 */
import { act, fireEvent, render } from "@testing-library/react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ApiClientProvider, apiQueryKeys } from "@sergeant/api-client/react";
import { createApiClient } from "@sergeant/api-client";
import { mealTypeByNow } from "@sergeant/nutrition-domain";

import type { PickImageJpegResult } from "../../lib/pickImageJpegForNutritionApi";
import { AddMealSheet, type MealSavePayload } from "../AddMealSheet";

jest.mock("../../lib/pickImageJpegForNutritionApi", () => ({
  pickResizeAndReadBase64Jpeg: jest.fn(),
  captureResizeAndReadBase64Jpeg: jest.fn(),
}));

import {
  pickResizeAndReadBase64Jpeg,
  captureResizeAndReadBase64Jpeg,
} from "../../lib/pickImageJpegForNutritionApi";

const mockedPick = pickResizeAndReadBase64Jpeg as jest.MockedFunction<
  typeof pickResizeAndReadBase64Jpeg
>;
const mockedCapture = captureResizeAndReadBase64Jpeg as jest.MockedFunction<
  typeof captureResizeAndReadBase64Jpeg
>;

const OK_PICK: PickImageJpegResult = {
  status: "ok",
  base64: "QkFTRTY0",
  mimeType: "image/jpeg",
};

const testUser = {
  user: {
    id: "test-user",
    email: "test@example.com",
    name: "Test User",
    image: null,
    emailVerified: true,
    createdAt: "2026-04-21T00:00:00.000Z",
  },
};

interface FetchCall {
  url: string;
  body: unknown;
}

function createTestApiClient(
  responder: (call: FetchCall) => {
    ok: boolean;
    status: number;
    body: unknown;
    networkError?: boolean;
  },
): { client: ReturnType<typeof createApiClient>; calls: FetchCall[] } {
  const calls: FetchCall[] = [];
  const client = createApiClient({
    baseUrl: "http://127.0.0.1",
    fetchImpl: (async (input: unknown, init?: RequestInit) => {
      const url = typeof input === "string" ? input : String(input);
      let parsedBody: unknown = null;
      const rawBody = init?.body;
      if (typeof rawBody === "string") {
        try {
          parsedBody = JSON.parse(rawBody);
        } catch {
          parsedBody = rawBody;
        }
      }
      const call = { url, body: parsedBody };
      calls.push(call);
      const r = responder(call);
      if (r.networkError) {
        throw new TypeError("Network request failed");
      }
      return {
        ok: r.ok,
        status: r.status,
        headers: new Headers({ "content-type": "application/json" }),
        text: async () => JSON.stringify(r.body),
      } as Response;
    }) as typeof fetch,
  });
  return { client, calls };
}

function renderSheet(
  client: ReturnType<typeof createApiClient>,
  onSave: (meal: MealSavePayload) => void = jest.fn(),
): ReturnType<typeof render> {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Infinity, gcTime: Infinity },
    },
  });
  queryClient.setQueryData(apiQueryKeys.me.current(), testUser);
  return render(
    <ApiClientProvider client={client}>
      <QueryClientProvider client={queryClient}>
        <AddMealSheet open onClose={jest.fn()} onSave={onSave} />
      </QueryClientProvider>
    </ApiClientProvider>,
  );
}

beforeEach(() => {
  mockedPick.mockReset();
  mockedCapture.mockReset();
  mockedPick.mockResolvedValue(OK_PICK);
  mockedCapture.mockResolvedValue(OK_PICK);
});

describe("AddMealSheet photo analyze error handling", () => {
  it("keeps the source choices when the gallery closes without a photo", async () => {
    mockedPick.mockResolvedValueOnce({ status: "cancel" });
    const { client, calls } = createTestApiClient(() => ({
      ok: true,
      status: 200,
      body: {},
    }));
    const sheet = renderSheet(client);
    await act(async () => {
      fireEvent.press(sheet.getByTestId("add-meal-open-photo-library"));
    });
    expect(calls).toHaveLength(0);
    expect(sheet.getByTestId("add-meal-source-manual")).toBeTruthy();
    expect(sheet.queryByTestId("add-meal-source-err")).toBeNull();
  });

  it("shows the native picker error without sending a photo request", async () => {
    mockedCapture.mockResolvedValueOnce({
      status: "error",
      message: "Немає доступу до камери.",
    });
    const { client, calls } = createTestApiClient(() => ({
      ok: true,
      status: 200,
      body: {},
    }));
    const sheet = renderSheet(client);
    await act(async () => {
      fireEvent.press(sheet.getByTestId("add-meal-open-photo-camera"));
    });
    expect(calls).toHaveLength(0);
    expect(sheet.getByTestId("add-meal-source-err").props.children).toBe(
      "Немає доступу до камери.",
    );
  });

  it("keeps the source choices and explains an empty photo result", async () => {
    const { client } = createTestApiClient(() => ({
      ok: true,
      status: 200,
      body: { result: null },
    }));
    const sheet = renderSheet(client);
    await act(async () => {
      fireEvent.press(sheet.getByTestId("add-meal-open-photo-library"));
    });
    expect(sheet.getByTestId("add-meal-source-err").props.children).toMatch(
      /Порожня відповідь сервера/,
    );
    expect(sheet.queryByTestId("add-meal-save")).toBeNull();
  });

  it("shows the AI-quota message on 402", async () => {
    const { client } = createTestApiClient(() => ({
      ok: false,
      status: 402,
      body: { error: "Payment Required" },
    }));

    const { getByTestId, findByTestId } = renderSheet(client);

    await act(async () => {
      fireEvent.press(getByTestId("add-meal-open-photo-library"));
    });

    const err = await findByTestId("add-meal-source-err");
    expect(err.props.children).toMatch(/AI-квоту/i);
  });

  it("shows the AI-quota message on 429", async () => {
    const { client } = createTestApiClient(() => ({
      ok: false,
      status: 429,
      body: { error: "Too Many Requests" },
    }));

    const { getByTestId, findByTestId } = renderSheet(client);

    await act(async () => {
      fireEvent.press(getByTestId("add-meal-open-photo-library"));
    });

    const err = await findByTestId("add-meal-source-err");
    expect(err.props.children).toMatch(/AI-квоту/i);
  });

  it("shows the offline message on a network failure", async () => {
    const { client } = createTestApiClient(() => ({
      ok: false,
      status: 0,
      body: null,
      networkError: true,
    }));

    const { getByTestId, findByTestId } = renderSheet(client);

    await act(async () => {
      fireEvent.press(getByTestId("add-meal-open-photo-library"));
    });

    const err = await findByTestId("add-meal-source-err");
    expect(err.props.children).toMatch(/звʼязку/i);
  });

  it("shows the too-large message on 413", async () => {
    const { client } = createTestApiClient(() => ({
      ok: false,
      status: 413,
      body: { error: "Payload Too Large" },
    }));

    const { getByTestId, findByTestId } = renderSheet(client);

    await act(async () => {
      fireEvent.press(getByTestId("add-meal-open-photo-library"));
    });

    const err = await findByTestId("add-meal-source-err");
    expect(err.props.children).toMatch(/велике фото/i);
  });

  it("applies a valid 200 result and advances to the fill step", async () => {
    const { client, calls } = createTestApiClient(() => ({
      ok: true,
      status: 200,
      body: {
        result: {
          dishName: "Грецький салат",
          confidence: 0.9,
          portion: { label: "тарілка", gramsApprox: 220 },
          ingredients: [{ name: "Огірок", notes: null }],
          macros: { kcal: 320, protein_g: 8, fat_g: 24, carbs_g: 18 },
          questions: [],
        },
        rawText: null,
      },
    }));

    const { getByTestId, findByDisplayValue } = renderSheet(client);

    await act(async () => {
      fireEvent.press(getByTestId("add-meal-open-photo-library"));
    });

    expect(await findByDisplayValue("Грецький салат")).toBeTruthy();
    expect(getByTestId("add-meal-save")).toBeTruthy();

    const analyzeCall = calls.find((c) =>
      c.url.includes("nutrition/analyze-photo"),
    );
    expect(analyzeCall).toBeDefined();
    const body = analyzeCall!.body as {
      image_base64?: string;
      mime_type?: string;
      locale?: string;
    };
    expect(body.image_base64).toBe("QkFTRTY0");
    expect(body.mime_type).toBe("image/jpeg");
    expect(body.locale).toBe("uk-UA");
  });

  it("stays on the photo step and explains the refusal when isFood is false", async () => {
    // Web-parity з `PhotoAnalyzeCard` → `NotFoodNotice`: перехід на «fill»
    // означав би форму прийому їжі з назвою «Кіт» і порожніми КБЖВ.
    const { client } = createTestApiClient(() => ({
      ok: true,
      status: 200,
      body: {
        result: {
          isFood: false,
          dishName: "Кіт",
          confidence: 1,
          portion: null,
          ingredients: [],
          macros: { kcal: null, protein_g: null, fat_g: null, carbs_g: null },
          questions: [],
        },
        rawText: null,
      },
    }));

    const { getByTestId, findByTestId, queryByDisplayValue } =
      renderSheet(client);

    await act(async () => {
      fireEvent.press(getByTestId("add-meal-open-photo-library"));
    });

    const err = await findByTestId("add-meal-source-err");
    expect(err.props.children).toMatch(/Не бачу тут страви/);
    expect(err.props.children).toMatch(/Кіт/);
    expect(queryByDisplayValue("Кіт")).toBeNull();
  });
});

describe("AddMealSheet photo refinement", () => {
  const initial = {
    dishName: "Паста",
    confidence: 0.8,
    portion: { label: "тарілка", gramsApprox: 220 },
    ingredients: [{ name: "Паста" }],
    macros: { kcal: 320, protein_g: 8, fat_g: 12, carbs_g: 45 },
    questions: ["Який соус?", "Був сир?"],
  };

  it("recalculates macros from portion and answers while retaining the selected meal and time", async () => {
    const refined = {
      ...initial,
      portion: { label: "тарілка", gramsApprox: 185 },
      macros: { kcal: 250, protein_g: 7, fat_g: 8, carbs_g: 38 },
      questions: [],
    };
    const { client, calls } = createTestApiClient(({ url }) => ({
      ok: true,
      status: 200,
      body: { result: url.includes("/refine-photo") ? refined : initial },
    }));
    const onSave = jest.fn();
    const sheet = renderSheet(client, onSave);

    await act(async () => {
      fireEvent.press(sheet.getByTestId("add-meal-open-photo-camera"));
    });
    expect(mockedCapture).toHaveBeenCalledTimes(1);
    expect(mockedPick).not.toHaveBeenCalled();
    expect(sheet.getByDisplayValue("220")).toBeTruthy();

    const isDinner = mealTypeByNow() === "dinner";
    const mealLabel = isDinner ? "Сніданок" : "Вечеря";
    fireEvent.press(sheet.getByLabelText(mealLabel));
    const timeButton = sheet.queryByLabelText(/^Змінити час/);
    if (timeButton) fireEvent.press(timeButton);
    const timeInput = sheet.getByLabelText("Час");
    const chosenTime = timeInput.props.value === "05:43" ? "21:17" : "05:43";
    fireEvent.changeText(timeInput, chosenTime);
    fireEvent.changeText(sheet.getByPlaceholderText("напр. 180"), "180,5");
    const [sauceAnswer, cheeseAnswer] = sheet.getAllByPlaceholderText(
      "Відповідь, якщо треба",
    );
    fireEvent.changeText(sauceAnswer!, " Томатний ");
    fireEvent.changeText(cheeseAnswer!, "   ");

    await act(async () => {
      fireEvent.press(sheet.getByTestId("add-meal-refine-submit"));
    });
    expect(calls.filter(({ url }) => url.includes("/refine-photo"))).toEqual([
      {
        url: expect.stringContaining("/refine-photo"),
        body: {
          image_base64: OK_PICK.base64,
          mime_type: OK_PICK.mimeType,
          locale: "uk-UA",
          prior_result: initial,
          portion_grams: 180.5,
          qna: [{ question: "Який соус?", answer: "Томатний" }],
        },
      },
    ]);
    expect(sheet.getByDisplayValue("185")).toBeTruthy();
    fireEvent.press(sheet.getByTestId("add-meal-save"));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        time: chosenTime,
        mealType: isDinner ? "breakfast" : "dinner",
        name: "Паста",
        macros: refined.macros,
        source: "photo",
        macroSource: "photoAI",
      }),
    );
  });

  it.each([
    {
      name: "an empty result",
      refine: { ok: true, status: 200, body: { result: null } },
      error: /Порожня відповідь/,
    },
    {
      name: "a non-food result",
      refine: {
        ok: true,
        status: 200,
        body: { result: { ...initial, isFood: false, dishName: "Чашка" } },
      },
      error: /Чашка/,
    },
    {
      name: "a network failure",
      refine: { ok: false, status: 0, body: null, networkError: true },
      error: /звʼязку/,
    },
  ])("retains the editable draft after $name", async ({ refine, error }) => {
    const { client, calls } = createTestApiClient(({ url }) =>
      url.includes("/refine-photo")
        ? refine
        : { ok: true, status: 200, body: { result: initial } },
    );
    const onSave = jest.fn();
    const sheet = renderSheet(client, onSave);
    await act(async () => {
      fireEvent.press(sheet.getByTestId("add-meal-open-photo-library"));
    });
    fireEvent.changeText(sheet.getByTestId("add-meal-name"), "Моя паста");
    fireEvent.changeText(sheet.getByPlaceholderText("напр. 180"), "0");
    await act(async () => {
      fireEvent.press(sheet.getByTestId("add-meal-refine-submit"));
    });
    expect(
      calls.find(({ url }) => url.includes("/refine-photo"))?.body,
    ).toMatchObject({
      portion_grams: null,
      qna: [],
    });
    expect(sheet.getByTestId("add-meal-fill-err").props.children).toMatch(
      error,
    );
    fireEvent.press(sheet.getByTestId("add-meal-save"));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Моя паста", macros: initial.macros }),
    );
  });
});
