// @vitest-environment jsdom
// Status: Active
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { useShoppingList } from "../hooks/useShoppingList";
import { ShoppingPreview } from "./ShoppingPreview";

const { persistShoppingList } = vi.hoisted(() => ({
  persistShoppingList: vi.fn(),
}));

vi.mock("../lib/shoppingListStorage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/shoppingListStorage")>()),
  persistShoppingList,
}));
vi.mock("../hooks/usePantryFirstPullPending", () => ({
  usePantryFirstPullPending: () => false,
}));

function PreviewFixture() {
  const shopping = useShoppingList();
  if (shopping.preview) {
    return <ShoppingPreview shopping={shopping} pantryItems={[]} />;
  }
  return (
    <button
      type="button"
      onClick={() =>
        shopping.previewGeneratedList([
          {
            name: "Інше",
            items: [
              {
                id: "rice",
                name: "Рис",
                quantity: "200 г",
                note: "",
                checked: false,
              },
            ],
          },
        ])
      }
    >
      Відкрити попередній список
    </button>
  );
}

it("зберігає попередній список для повтору після відмови сховища", async () => {
  const user = userEvent.setup();
  persistShoppingList
    .mockReset()
    .mockReturnValueOnce(false)
    .mockReturnValue(true);
  render(<PreviewFixture />);
  await user.click(
    screen.getByRole("button", { name: "Відкрити попередній список" }),
  );
  const dialog = screen.getByRole("dialog", { name: "Перевір список покупок" });
  const save = within(dialog).getByRole("button", { name: "Зберегти список" });

  await user.click(save);
  expect(dialog).toBeVisible();
  expect(within(dialog).getByRole("alert")).toHaveTextContent(
    "Список не збережено",
  );
  expect(within(dialog).getByText(/Рис/)).toBeVisible();

  await user.click(save);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(persistShoppingList).toHaveBeenCalledTimes(2);
});
