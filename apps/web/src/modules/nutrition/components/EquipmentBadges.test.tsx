// @vitest-environment jsdom
/**
 * Last validated: 2026-11-30
 * Status: Active
 */
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { EquipmentBadges } from "./EquipmentBadges";
import { readEquipment } from "../lib/equipmentDisplay";

describe("EquipmentBadges", () => {
  it("null: нічого", () => {
    const { container } = render(<EquipmentBadges equipment={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("прилад є у списку: лише чип приладу", () => {
    render(
      <EquipmentBadges
        equipment={readEquipment({ id: "airfryer", missing: false })}
      />,
    );
    expect(screen.getByText("Аерогриль")).toBeInTheDocument();
    expect(screen.queryByText(/Потрібен/)).toBeNull();
  });

  it("missing: чип-попередження за родом приладу", () => {
    const { rerender } = render(
      <EquipmentBadges
        equipment={readEquipment({ id: "oven", missing: true })}
      />,
    );
    // Лише чип-попередження, без подвійного чипа приладу.
    expect(screen.queryByText("Духовка")).toBeNull();
    expect(screen.getByText("Потрібна духовка")).toBeInTheDocument();
    rerender(
      <EquipmentBadges
        equipment={readEquipment({ id: "blender", missing: true })}
      />,
    );
    expect(screen.getByText("Потрібен блендер")).toBeInTheDocument();
    rerender(
      <EquipmentBadges
        equipment={readEquipment({
          id: "other",
          label: "Тандир",
          missing: true,
        })}
      />,
    );
    expect(screen.getByText("Потрібно: Тандир")).toBeInTheDocument();
  });
});
