// Status: Active
import { createContext, type ReactNode } from "react";

// Оболонка надає дію, а меню визначає, де і коли для неї є місце.
export const BottomNavRow = createContext<ReactNode>(null);
