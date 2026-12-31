import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { messages } from "@shared/i18n/uk";
import { Button } from "@shared/components/ui/Button";
import { loadDigest } from "./useWeeklyDigest";
import { adoptServerDigest, readServerDigest } from "./digestServerCopy";
import { WeeklyDigestCard } from "./WeeklyDigestCard";

// Монтується окремо від Головної, щоб запрошення саме не запускало збір.
export function LinkedWeeklyDigest({ weekKey }: { weekKey: string }) {
  const copy = messages.sergeant.linkedDigest;
  const navigate = useNavigate();
  const client = useQueryClient();
  const root = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"reading" | "ready" | "error">(() =>
    loadDigest(weekKey) ? "ready" : "reading",
  );
  const close = () => void navigate("/", { replace: true });
  useEffect(() => {
    root.current?.focus();
    if (state !== "reading") return;
    let active = true;
    void readServerDigest(client, weekKey)
      .then((digest) => {
        if (!active) return;
        if (digest && digest.weekKey === weekKey && !loadDigest(weekKey))
          adoptServerDigest(client, digest);
        setState("ready");
      })
      .catch(() => {
        if (active) setState(loadDigest(weekKey) ? "ready" : "error");
      });
    return () => {
      active = false;
    };
  }, [client, weekKey, state]);
  return (
    <div
      ref={root}
      tabIndex={-1}
      aria-label={copy.title}
      role="region"
      className="outline-none"
    >
      {state === "ready" ? (
        <WeeklyDigestCard linkedWeek={weekKey} onCollapse={close} />
      ) : (
        <>
          <p role="status" className="py-3 text-style-body text-muted">
            {state === "error" ? copy.readError : copy.reading}
          </p>
          {state === "error" && (
            <Button onClick={() => setState("reading")}>{copy.retry}</Button>
          )}
          <Button variant="text" onClick={close}>
            {copy.home}
          </Button>
        </>
      )}
    </div>
  );
}
