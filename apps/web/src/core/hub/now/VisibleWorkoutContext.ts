// Status: Active
import { createContext } from "react";

/** Ідентифікатор сесії, до якої зараз можна повернутися над меню. */
export const VisibleWorkoutContext = createContext<string | null>(null);
