import { describe, expect, it } from "vitest";
import {
  equipmentRequest,
  recipeEquipmentRequest,
  resolvePreferredEquipment,
} from "./equipmentRequest";

describe("equipmentRequest", () => {
  it("порожня техніка або сміття: undefined, поле в запит не кладеться", () => {
    expect(equipmentRequest({})).toBeUndefined();
    expect(
      equipmentRequest({ kitchenEquipment: [], kitchenEquipmentCustom: [] }),
    ).toBeUndefined();
    expect(
      equipmentRequest({
        kitchenEquipment: ["nope"],
        kitchenEquipmentCustom: ["  "],
      }),
    ).toBeUndefined();
  });

  it("нормалізує так само, як сервер", () => {
    expect(
      equipmentRequest({
        kitchenEquipment: ["oven", "oven", "nope"],
        kitchenEquipmentCustom: [" Казан ", "казан", "{Тандир}"],
      }),
    ).toEqual({ owned: ["oven"], custom: ["Казан", "Тандир"] });
  });
});

describe("resolvePreferredEquipment / recipeEquipmentRequest", () => {
  const prefs = {
    kitchenEquipment: ["airfryer"],
    kitchenEquipmentCustom: ["Казан"],
  };

  it("id зі списку й свій прилад без урахування регістру", () => {
    expect(resolvePreferredEquipment(prefs, "airfryer")).toBe("airfryer");
    expect(resolvePreferredEquipment(prefs, "казан")).toBe("Казан");
  });

  it("чужого приладу, порожнього й null немає", () => {
    expect(resolvePreferredEquipment(prefs, "oven")).toBeNull();
    expect(resolvePreferredEquipment(prefs, "")).toBeNull();
    expect(resolvePreferredEquipment(prefs, null)).toBeNull();
  });

  it("preferred іде в запит рецептів лише коли валідний", () => {
    expect(recipeEquipmentRequest(prefs, "airfryer")).toEqual({
      owned: ["airfryer"],
      custom: ["Казан"],
      preferred: "airfryer",
    });
    expect(recipeEquipmentRequest(prefs, "oven")).toEqual({
      owned: ["airfryer"],
      custom: ["Казан"],
    });
    expect(recipeEquipmentRequest({}, "airfryer")).toBeUndefined();
  });
});

describe("preferred збігається за equipmentNameKey", () => {
  it("«Тандир.» при своєму «Тандир»; «...» не збігається ні з чим", () => {
    const prefs = { kitchenEquipmentCustom: ["Тандир"] };
    expect(resolvePreferredEquipment(prefs, "Тандир.")).toBe("Тандир");
    expect(resolvePreferredEquipment(prefs, "...")).toBeNull();
  });
});
