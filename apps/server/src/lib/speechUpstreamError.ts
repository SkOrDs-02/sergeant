/**
 * Відмова провайдера озвучки (`POST /api/speech`). Один клас на всіх
 * провайдерів: хендлеру важливі лише статус для клієнта і `outcome` для
 * метрик, а не те, хто саме відмовив.
 */
export class SpeechUpstreamError extends Error {
  public readonly status: number;
  public readonly outcome: string;
  constructor(message: string, status: number, outcome: string) {
    super(message);
    this.name = "SpeechUpstreamError";
    this.status = status;
    this.outcome = outcome;
  }
}
