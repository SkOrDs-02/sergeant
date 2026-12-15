/**
 * «Неправильні дані» на продукті зі спільної бази (spec
 * nutrition-shared-products Р5): три скарги від різних людей ховають
 * версію. Одна людина скаржиться на версію один раз, повтор сервер ігнорує.
 *
 * Status: Active
 * Last validated: 2026-12-14
 */
import { useState } from "react";
import { Button } from "@shared/components/ui/Button";
import { reportSharedFood } from "../../lib/sharedProducts";

const REPORT_LABEL = "Неправильні дані";
// Окремим рядком, а не хвостом назви: назва в картці обрізається
// трикрапкою, і підпис джерела зникав разом із нею (стенд 2026-12-14).
const SOURCE_CAPTION = "Спільна база";

interface ReportSharedProductButtonProps {
  barcode: string;
}

export function ReportSharedProductButton({
  barcode,
}: ReportSharedProductButtonProps) {
  const [state, setState] = useState<"idle" | "busy" | "done">("idle");
  const [message, setMessage] = useState("");

  async function handleReport() {
    setState("busy");
    const res = await reportSharedFood(barcode);
    if (res.ok) {
      setState("done");
      setMessage(
        res.hidden
          ? "Дякую. Цю версію сховано, поки хтось не внесе правильну."
          : "Дякую, скаргу враховано. Перевір числа з етикеткою перед збереженням.",
      );
    } else {
      setState("idle");
      setMessage(res.message);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-x-2">
      <span className="text-style-caption text-subtle">{SOURCE_CAPTION}</span>
      {state !== "done" && (
        <Button
          type="button"
          variant="text"
          size="sm"
          disabled={state === "busy"}
          onClick={() => void handleReport()}
        >
          {REPORT_LABEL}
        </Button>
      )}
      {message && (
        <span className="text-style-caption text-muted" role="status">
          {message}
        </span>
      )}
    </div>
  );
}
