/** Status: Active */
import { useState } from "react";
import { Sheet } from "@shared/components/ui/Sheet";
import { Button } from "@shared/components/ui/Button";
import { Input } from "@shared/components/ui/Input";
import { messages } from "@shared/i18n/uk";
import { emitHubBus } from "@shared/lib/modules/hubBus";
import {
  saveFirstRecord,
  parseFirstAmount,
  type FirstKind,
  type FirstSavedRecord,
} from "./firstRecord";

type Props = {
  moduleId: FirstKind;
  initialName: string;
  onClose: () => void;
  onSaved: (record: FirstSavedRecord) => void;
};
export function FirstRecordSheet({
  moduleId,
  initialName,
  onClose,
  onSaved,
}: Props) {
  const [name, setName] = useState(initialName);
  const [raw, setRaw] = useState("");
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const copy = messages.firstAction.actions[moduleId];
  const habit = moduleId === "routine";
  // Після часткового запису повтор має оновити ту саму звичку.
  const [habitId] = useState(() =>
    habit ? "hab-" + crypto.randomUUID() : undefined,
  );
  const expense = moduleId === "finyk";
  const calories = raw.trim();
  const value = expense
    ? parseFirstAmount(raw)
    : /^\d{1,5}$/.test(calories) && Number(calories) <= 10000
      ? Number(calories)
      : null;
  // Порожня калорійність означає «невідомо», а введений нуль лишається нулем.
  const unknownCalories = moduleId === "nutrition" && !calories;
  const valid = !!name.trim() && (habit || unknownCalories || value !== null);
  async function submit() {
    if (!valid || pending) return;
    setPending(true);
    setFailed(false);
    try {
      const result = await saveFirstRecord(
        moduleId,
        name.trim(),
        value,
        habitId,
      );
      if (!result) {
        setFailed(true);
        return;
      }
      onSaved(result);
      emitHubBus("storageUpdated", undefined);
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }
  return (
    <Sheet
      open
      onClose={() => {
        if (!pending) onClose();
      }}
      title={copy.title}
    >
      <form
        className="space-y-4 pb-5"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <Input
          id="first-record-name"
          showCharCount={false}
          label={habit ? messages.firstAction.habit : messages.firstAction.name}
          value={name}
          maxLength={100}
          data-autofocus={!initialName || habit ? true : undefined}
          disabled={pending}
          onChange={(event) => setName(event.target.value)}
        />
        {!habit && (
          <Input
            id="first-record-amount"
            label={
              expense
                ? messages.firstAction.amount
                : messages.firstAction.calories
            }
            inputMode={expense ? "decimal" : "numeric"}
            data-autofocus={initialName ? true : undefined}
            value={raw}
            disabled={pending}
            onChange={(event) => setRaw(event.target.value)}
          />
        )}
        {raw && !unknownCalories && value === null && (
          <p role="alert" className="text-style-body text-danger">
            {expense
              ? messages.firstAction.amountError
              : messages.firstAction.caloriesError}
          </p>
        )}
        {failed && (
          <p role="alert" className="text-style-body text-danger">
            {messages.onboarding.presetSaveFailed}
          </p>
        )}
        <Button
          type="submit"
          variant="solid"
          className="min-h-[44px] h-auto w-full whitespace-normal py-3"
          disabled={!valid || pending}
        >
          {copy.submit}
        </Button>
      </form>
    </Sheet>
  );
}
