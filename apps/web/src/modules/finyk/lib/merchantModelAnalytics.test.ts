import { describe, expect, it } from "vitest";
import { modelCategoryReviewPayload } from "./merchantModelAnalytics";

const auto = {
  kind: "expense" as const,
  categoryId: "home",
  confidence: 0.9,
  auto: true,
};
const hint = {
  kind: "expense" as const,
  categoryId: "home",
  confidence: 0.6,
  auto: false,
};

describe("modelCategoryReviewPayload", () => {
  it("прийняту підказку пише як accepted", () => {
    expect(modelCategoryReviewPayload(hint, "home", "hint")).toEqual({
      mode: "suggestion",
      outcome: "accepted",
      model_category: "home",
      chosen_kind: "builtin",
      chosen_category: "home",
      confidence_bucket: "50_80",
    });
  });

  it("зміну «авто» на іншу вбудовану пише як corrected", () => {
    expect(modelCategoryReviewPayload(auto, "food", "picker")).toMatchObject({
      mode: "auto",
      outcome: "corrected",
      chosen_kind: "builtin",
      chosen_category: "food",
      confidence_bucket: "gte80",
    });
  });

  it("id кастомної категорії не шле", () => {
    expect(
      modelCategoryReviewPayload(auto, "custom_123abc", "picker"),
    ).toMatchObject({ chosen_kind: "custom", chosen_category: null });
  });

  it("закріплення «авто» і вибір у списку при підказці не шле", () => {
    expect(modelCategoryReviewPayload(auto, "home", "picker")).toBeNull();
    expect(modelCategoryReviewPayload(hint, "food", "picker")).toBeNull();
  });

  it("низьку впевненість кладе в lt50", () => {
    expect(
      modelCategoryReviewPayload({ ...hint, confidence: 0.3 }, "home", "hint")
        ?.confidence_bucket,
    ).toBe("lt50");
  });

  it("«Не те» на підказці пише як dismissed без вибору", () => {
    expect(modelCategoryReviewPayload(hint, null, "dismiss")).toEqual({
      mode: "suggestion",
      outcome: "dismissed",
      model_category: "home",
      chosen_kind: "none",
      chosen_category: null,
      confidence_bucket: "50_80",
    });
    expect(modelCategoryReviewPayload(auto, null, "dismiss")).toBeNull();
  });

  it("прийнята підказка надходження пише вбудований id вибору", () => {
    const income = {
      kind: "income" as const,
      categoryId: "salary",
      confidence: 0.7,
      auto: false,
    };
    expect(modelCategoryReviewPayload(income, "salary", "hint")).toMatchObject({
      outcome: "accepted",
      chosen_kind: "builtin",
      chosen_category: "salary",
    });
  });
});
