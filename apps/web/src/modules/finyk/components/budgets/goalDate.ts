/** Status: Active */
import { classifyDateBound } from "@shared/lib/time/dateBounds";

export function isGoalDateValid(value: string): boolean {
  return value === "" || classifyDateBound(value) !== "invalid";
}
