import type { PlateLoad } from "@sergeant/fizruk-domain";
import { messages } from "@shared/i18n/uk";
import { fmtLoose } from "./numberFmt";

const t = messages.fizruk.plates;

/** «82,5 кг»; диски мають два знаки після коми (1,25). */
export function kgText(kg: number): string {
  return `${fmtLoose(kg, 2)}\u202F${t.kg}`;
}

export function platesText(plates: readonly number[], separator = " + ") {
  return plates.map((kg) => fmtLoose(kg, 2)).join(separator);
}

/** «На бік: 25 + 5», «Лише гриф» або найближчі ваги, які зібрати можна. */
export function plateLoadText(load: PlateLoad, barKg: number): string {
  if (load.kind === "below_bar") {
    return t.belowBar.replace("{bar}", kgText(barKg));
  }
  if (load.kind === "exact") {
    return load.perSide.length === 0
      ? t.barOnly
      : t.perSide.replace("{plates}", platesText(load.perSide));
  }
  const weights =
    load.upperKg === null
      ? kgText(load.lowerKg)
      : `${fmtLoose(load.lowerKg, 2)} ${t.or} ${kgText(load.upperKg)}`;
  return t.nearest.replace("{weights}", weights);
}
