import { EXPORT_CLAIM_SHORT } from "../content/exportClaim";

/**
 * Коротка формула експорту з посиланням на /vyhid, де стоїть повна
 * (`content/exportClaim.ts`). Посилання тут, а не на кожній сторінці, щоб
 * рядок і його продовження не розʼїхались.
 */
export default function ExportClaimShort() {
  return (
    <>
      {EXPORT_CLAIM_SHORT}{" "}
      <a
        href="/vyhid"
        className="font-semibold text-foreground underline decoration-cardline-strong underline-offset-4 transition hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
      >
        Як забрати обидва
      </a>
      .
    </>
  );
}
