/** Status: Active. Старі посилання відкривають актуальний перший екран. */
import { RedirectTo } from "../app/RedirectTo";
export function Component() {
  return <RedirectTo to="/" />;
}
