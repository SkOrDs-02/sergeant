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
