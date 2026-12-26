/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const { active } = vi.hoisted(() => ({ active: { value: [] as string[] } }));
vi.mock("@shared/lib/modules/moduleFacts", () => ({
  readActiveModules: () => active.value,
}));

import { ChatStarters } from "./ChatStarters";

beforeEach(() => {
  active.value = ["finyk", "nutrition"];
});
afterEach(cleanup);

describe("ChatStarters", () => {
  it("чотири питання, тап одразу надсилає текст питання", () => {
    const onAsk = vi.fn();
    render(<ChatStarters online onAsk={onAsk} />);
    expect(screen.getAllByRole("button")).toHaveLength(4);
    fireEvent.click(screen.getByText("Куди пішли гроші цього тижня?"));
    expect(onAsk).toHaveBeenCalledWith("Куди пішли гроші цього тижня?");
  });

  it("про вимкнені модулі не питає", () => {
    active.value = ["routine"];
    render(<ChatStarters online onAsk={vi.fn()} />);
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual([
      "Що важливого на сьогодні?",
      "Чим цей тиждень відрізняється від минулого?",
    ]);
  });

  it("без мережі питання вимкнені", () => {
    render(<ChatStarters online={false} onAsk={vi.fn()} />);
    for (const b of screen.getAllByRole("button")) expect(b).toBeDisabled();
  });
});
