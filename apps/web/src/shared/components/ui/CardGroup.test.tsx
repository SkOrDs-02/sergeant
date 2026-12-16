/** @vitest-environment jsdom */
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";

import { Card } from "./Card";
import { CardGroup, CardGroupExit } from "./CardGroup";

describe("CardGroup", () => {
  it("розділ у групі стає рядком, а вкладена картка лишається панеллю", () => {
    render(
      <CardGroup>
        <Card data-testid="section">
          <Card data-testid="nested">форма</Card>
        </Card>
      </CardGroup>,
    );
    expect(screen.getByTestId("section").className).toContain("rounded-none");
    const nested = screen.getByTestId("nested").className;
    expect(nested).toContain("rounded-panel");
    expect(nested).not.toContain("rounded-none");
  });

  it("межа групи повертає звичайні картки розділу, що не є Card", () => {
    render(
      <CardGroup>
        <CardGroupExit>
          <Card data-testid="overlay">шторка</Card>
        </CardGroupExit>
      </CardGroup>,
    );
    expect(screen.getByTestId("overlay").className).toContain("rounded-panel");
  });
});
