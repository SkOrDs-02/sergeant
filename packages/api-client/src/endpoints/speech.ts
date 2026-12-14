import {
  SPEECH_PROVIDER_IDS,
  SpeechRequestSchema as SharedSpeechRequestSchema,
  type SpeechProviderId,
  z,
} from "@sergeant/shared";
import type { HttpClient } from "../httpClient";
import type { RequestOptions } from "../types";

/**
 * `POST /api/speech`: озвучка відповіді чату голосом ElevenLabs.
 *
 * Успішна відповідь бінарна (`audio/mpeg`), тому запит іде з
 * `parse: "raw"`, а результат це discriminated union: для веба будь-яка
 * відмова означає «озвуч голосом пристрою», і розрізняти треба лише
 * вичерпану денну стелю (про неї людині кажемо один раз).
 */

export const SpeechRequestSchema = SharedSpeechRequestSchema;
export { SPEECH_PROVIDER_IDS, type SpeechProviderId };
export type SpeechRequest = z.infer<typeof SpeechRequestSchema>;

/** `code` у тілі 402, коли денну стелю витрат на озвучку вичерпано. */
export const SPEECH_USD_CAP_CODE = "SPEECH_USD_CAP";

export type SpeechOutcome =
  | { outcome: "ok"; audio: Blob }
  | { outcome: "cap_hit"; status: 402 }
  | {
      outcome: "unavailable";
      status: number;
      /**
       * Тимчасово, на час порівняння провайдерів: коротка причина відмови
       * (`code`, статус провайдера і його пояснення), яку веб показує в тості.
       */
      reason?: string;
    };

export interface SpeechEndpoints {
  synthesize: (
    body: SpeechRequest,
    opts?: Pick<RequestOptions, "signal">,
  ) => Promise<SpeechOutcome>;
}

interface SpeechErrorBody {
  code?: unknown;
  upstreamStatus?: unknown;
  detail?: unknown;
}

async function readErrorBody(res: Response): Promise<SpeechErrorBody> {
  try {
    const body: unknown = await res.json();
    return body && typeof body === "object" ? (body as SpeechErrorBody) : {};
  } catch {
    return {};
  }
}

function describeFailure(body: SpeechErrorBody): string | undefined {
  const parts = [
    typeof body.code === "string" ? body.code : null,
    typeof body.upstreamStatus === "number" ? body.upstreamStatus : null,
    typeof body.detail === "string" ? body.detail : null,
  ].filter((part) => part !== null);
  return parts.length > 0 ? parts.join(", ") : undefined;
}

export function createSpeechEndpoints(http: HttpClient): SpeechEndpoints {
  return {
    synthesize: async (body, { signal } = {}) => {
      const parsed = SpeechRequestSchema.parse(body);
      const res = await http.post<Response>("/api/speech", parsed, {
        signal,
        parse: "raw",
      });
      if (res.ok) {
        const audio = await res.blob();
        if (audio.size === 0) return { outcome: "unavailable", status: 502 };
        return { outcome: "ok", audio };
      }
      const errorBody = await readErrorBody(res);
      if (res.status === 402 && errorBody.code === SPEECH_USD_CAP_CODE) {
        return { outcome: "cap_hit", status: 402 };
      }
      const reason = describeFailure(errorBody);
      return {
        outcome: "unavailable",
        status: res.status,
        ...(reason ? { reason } : {}),
      };
    },
  };
}
