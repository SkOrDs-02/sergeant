import { fireEvent, render } from "@testing-library/react-native";
import { Alert } from "react-native";

import type { SavedRecipe } from "../../lib/recipeBookStore";
import { RecipeFormPage } from "../RecipeForm";

const mockRouter = {
  back: jest.fn(),
  replace: jest.fn(),
};
let mockParams: { id?: string; presetId?: string } = {};

jest.mock("expo-router", () => ({
  __esModule: true,
  useRouter: () => mockRouter,
  useLocalSearchParams: () => mockParams,
}));

const mockGetRecipeById = jest.fn();
const mockUpsertSavedRecipe = jest.fn();
const importedRecipe = {
  id: "rcp_imported",
  title: "Вівсяна каша",
  timeMinutes: 15,
  servings: 2,
  ingredients: [" Вівсянка\n  пластівці ", "Вода"],
  steps: ["Нагріти\nна слабкому вогні"],
  tips: ["Дати настоятися\n\nПодавати теплим "],
  macros: { kcal: 350, protein_g: 12, fat_g: 6, carbs_g: 53 },
  createdAt: 1,
  updatedAt: 2,
} satisfies SavedRecipe;

jest.mock("../../lib/recipeBookStore", () => ({
  getRecipeById: (...args: unknown[]) => mockGetRecipeById(...args),
  upsertSavedRecipe: (...args: unknown[]) => mockUpsertSavedRecipe(...args),
}));

describe("RecipeFormPage", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockParams = {};
    mockGetRecipeById.mockReturnValue(undefined);
    mockUpsertSavedRecipe.mockReturnValue({ id: "rcp_saved" });
    jest.spyOn(Alert, "alert").mockImplementation(jest.fn());
  });

  it("alerts when saving without a title", () => {
    const { getByTestId } = render(<RecipeFormPage testID="recipe-form" />);

    fireEvent.press(getByTestId("recipe-form-save"));

    expect(Alert.alert).toHaveBeenCalledWith(
      "Потрібна назва",
      "Введи назву рецепта",
    );
    expect(mockUpsertSavedRecipe).not.toHaveBeenCalled();
  });

  it("saves a new recipe with manual id, multiline fields, and macros", () => {
    const { getByTestId, getByPlaceholderText } = render(
      <RecipeFormPage testID="recipe-form" />,
    );

    fireEvent.changeText(getByTestId("recipe-form-title"), " Борщ ");
    fireEvent.changeText(getByTestId("recipe-form-id"), "borsch");
    fireEvent.changeText(getByPlaceholderText("45"), "60");
    fireEvent.changeText(getByPlaceholderText("2"), "4");
    fireEvent.changeText(getByPlaceholderText("ккал"), "450");
    fireEvent.changeText(getByPlaceholderText("білки"), "18");
    fireEvent.changeText(getByPlaceholderText("жири"), "12");
    fireEvent.changeText(getByPlaceholderText("вуглев."), "64");
    fireEvent.changeText(getByTestId("recipe-form-ing"), "буряк\n\nкартопля\n");
    fireEvent.changeText(getByTestId("recipe-form-steps"), "Нарізати\nВарити");
    fireEvent.press(getByTestId("recipe-form-save"));

    expect(mockUpsertSavedRecipe).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "borsch",
        title: "Борщ",
        timeMinutes: 60,
        servings: 4,
        ingredients: ["буряк", "картопля"],
        steps: ["Нарізати", "Варити"],
        macros: {
          kcal: 450,
          protein_g: 18,
          fat_g: 12,
          carbs_g: 64,
        },
      }),
    );
    expect(mockRouter.replace).toHaveBeenCalledWith({
      pathname: "/(tabs)/nutrition/recipe/[id]",
      params: { id: "rcp_saved" },
    });
  });

  it("seeds preset id for a missing recipe opened from RecipeDetail", () => {
    const { getByTestId, rerender } = render(
      <RecipeFormPage testID="recipe-form" />,
    );

    mockParams = { presetId: "rcp_missing" };
    rerender(<RecipeFormPage testID="recipe-form" />);

    expect(getByTestId("recipe-form-id").props.value).toBe("rcp_missing");

    fireEvent.changeText(getByTestId("recipe-form-title"), "Каша");
    fireEvent.press(getByTestId("recipe-form-save"));

    expect(mockUpsertSavedRecipe).toHaveBeenCalledWith(
      expect.objectContaining({ id: "rcp_missing", title: "Каша" }),
    );
  });

  it("seeds the missing recipe id when opened directly from RecipeDetail", () => {
    mockParams = { presetId: "rcp_missing" };
    const { getByTestId } = render(<RecipeFormPage testID="recipe-form" />);

    fireEvent.changeText(getByTestId("recipe-form-title"), "Каша");
    fireEvent.press(getByTestId("recipe-form-save"));
    expect(mockUpsertSavedRecipe).toHaveBeenCalledWith(
      expect.objectContaining({ id: "rcp_missing", title: "Каша" }),
    );
  });

  it.each([0, 2])(
    "retains a saved recipe with %i servings on rename",
    (servings) => {
      const recipe = {
        id: "rcp_saved",
        title: "Каша",
        timeMinutes: 15,
        servings,
        ingredients: ["Вівсянка", "Вода"],
        steps: ["Зварити"],
        tips: ["Дати настоятися"],
        macros: { kcal: 350, protein_g: 0, fat_g: null, carbs_g: 53 },
        components: [
          {
            name: "Вівсянка",
            grams: 100,
            foodId: "oats",
            per100: { kcal: 350, protein_g: 12, fat_g: 6, carbs_g: 53 },
          },
        ],
        cookedWeightG: 380,
        createdAt: 1,
      } satisfies Omit<SavedRecipe, "updatedAt">;
      mockParams = { id: recipe.id };
      mockGetRecipeById.mockReturnValue({ ...recipe, updatedAt: 2 });
      const { getByTestId } = render(<RecipeFormPage testID="recipe-form" />);

      const titleInput = getByTestId("recipe-form-title");
      expect(titleInput.props.value).toBe(recipe.title);
      fireEvent.changeText(titleInput, "Вівсяна каша");
      fireEvent.press(getByTestId("recipe-form-save"));
      expect(mockUpsertSavedRecipe).toHaveBeenCalledWith({
        ...recipe,
        title: "Вівсяна каша",
      });
    },
  );

  it("keeps imported ingredient, step, and tip text intact on rename", () => {
    mockParams = { id: importedRecipe.id };
    mockGetRecipeById.mockReturnValue(importedRecipe);
    const { getByTestId } = render(<RecipeFormPage testID="recipe-form" />);

    fireEvent.changeText(getByTestId("recipe-form-title"), "Ранкова каша");
    fireEvent.press(getByTestId("recipe-form-save"));

    expect(mockUpsertSavedRecipe).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Ранкова каша",
        ingredients: importedRecipe.ingredients,
        steps: importedRecipe.steps,
        tips: importedRecipe.tips,
      }),
    );
  });

  it("splits edited instructions into steps and keeps the other imported lists", () => {
    mockParams = { id: importedRecipe.id };
    mockGetRecipeById.mockReturnValue(importedRecipe);
    const { getByTestId, getByPlaceholderText } = render(<RecipeFormPage />);

    fireEvent.changeText(getByPlaceholderText("2"), "3");
    fireEvent.changeText(
      getByTestId("recipe-form-steps"),
      " Промити \n\n Варити ",
    );
    fireEvent.press(getByTestId("recipe-form-save"));

    expect(mockUpsertSavedRecipe).toHaveBeenCalledWith(
      expect.objectContaining({
        servings: 3,
        ingredients: importedRecipe.ingredients,
        steps: ["Промити", "Варити"],
        tips: importedRecipe.tips,
      }),
    );
  });
});
