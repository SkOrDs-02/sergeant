// Status: Active
import { fireEvent, render } from "@testing-library/react-native";
import { router } from "expo-router";
import { HubChatBody } from "../HubChatBody";
import { buildActionCard } from "../hubChatActionCards";
import { normalizeStoredMessages } from "../hubChatUtils";

jest.mock("expo-router", () => {
  const router = { push: jest.fn() };
  return { router, useRouter: () => router };
});

describe("HubChatBody action cards", () => {
  beforeEach(() => {
    jest.mocked(router.push).mockClear();
  });

  it("показує ознаку ризику й відкриває Фіник після натискання картки", () => {
    const card = buildActionCard({
      name: "create_transaction",
      input: { type: "expense", amount: 120 },
      result: "Записано",
    });
    if (!card) throw new Error("Очікувалася картка транзакції");
    const { getByRole, getByText } = render(
      <HubChatBody
        messages={[
          { id: "reply", role: "assistant", text: "Готово", cards: [card] },
        ]}
        loading={false}
        onCancel={jest.fn()}
        onPickSuggestion={jest.fn()}
      />,
    );

    expect(getByText("ризик")).toBeOnTheScreen();
    fireEvent.press(
      getByRole("button", { name: "Операцію записано: Витрата · 120 грн" }),
    );
    expect(router.push).toHaveBeenCalledWith("/(tabs)/finyk");
  });

  it("показує збережену картку незнайомого модуля без переходу", () => {
    const messages = normalizeStoredMessages([
      {
        id: "stored-reply",
        role: "assistant",
        text: "Результат попередньої дії",
        cards: [
          {
            id: "archived-card",
            toolName: "archived_tool",
            module: "archived_module",
            status: "completed",
            title: "Дію завершено",
            summary: "Збережений підсумок",
          },
        ],
      },
    ]);
    const { getByRole } = render(
      <HubChatBody
        messages={messages}
        loading={false}
        onCancel={jest.fn()}
        onPickSuggestion={jest.fn()}
      />,
    );

    const card = getByRole("button", {
      name: "Дію завершено: Збережений підсумок",
    });
    expect(card).toBeDisabled();
    fireEvent.press(card);
    expect(router.push).not.toHaveBeenCalled();
  });
});
