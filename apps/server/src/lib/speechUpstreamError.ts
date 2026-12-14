/**
 * Відмова провайдера озвучки (`POST /api/speech`). Один клас на всіх
 * провайдерів: хендлеру важливі лише статус для клієнта і `outcome` для
 * метрик, а не те, хто саме відмовив.
 *
 * `upstreamStatus` і `detail` тимчасові, на час порівняння провайдерів:
 * веб показує їх у тості, щоб причину відмови було видно без логів.
 */
export class SpeechUpstreamError extends Error {
  public readonly status: number;
  public readonly outcome: string;
  public readonly upstreamStatus: number | undefined;
  public readonly detail: string | undefined;
  constructor(
    message: string,
    status: number,
    outcome: string,
    upstream: { status?: number; detail?: string | undefined } = {},
  ) {
    super(message);
    this.name = "SpeechUpstreamError";
    this.status = status;
    this.outcome = outcome;
    this.upstreamStatus = upstream.status;
    this.detail = upstream.detail;
  }
}

const DETAIL_MAX_LENGTH = 200;

/**
 * Коротка причина відмови з тіла відповіді провайдера (`error.message`,
 * `message` або `error` рядком).
 *
 * AI-DANGER: тіло відмови може повторювати текст, який ми озвучували, а він
 * іде без маскування. Тому причина обрізається, а якщо в ній є початок
 * тексту, не повертається зовсім.
 */
export async function readUpstreamDetail(
  response: Response,
  text: string,
): Promise<string | undefined> {
  let raw: string;
  try {
    raw = await response.text();
  } catch {
    return undefined;
  }
  let detail: unknown;
  try {
    const body: unknown = JSON.parse(raw);
    if (body && typeof body === "object") {
      const { error, message } = body as { error?: unknown; message?: unknown };
      detail =
        error && typeof error === "object"
          ? (error as { message?: unknown }).message
          : (error ?? message);
    }
  } catch {
    return undefined;
  }
  if (typeof detail !== "string" || !detail.trim()) return undefined;
  const probe = text.trim().slice(0, 24);
  if (probe && detail.includes(probe)) return undefined;
  return detail.trim().slice(0, DETAIL_MAX_LENGTH);
}
