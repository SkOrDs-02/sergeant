// Status: Active
import { createContext } from "react";
type Side = "front" | "back";
export const AtlasSideContext = createContext<{
  side: Side;
  setSide: (next: Side) => void;
} | null>(null);
