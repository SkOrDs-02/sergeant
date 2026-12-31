import { env } from "../../env/env.js";

export const SILPO_CALLBACK_PATH = "/api/silpo/callback";

/** `redirect_uri` нашого OAuth-клієнта Сільпо; `null`, доки нема `PUBLIC_API_BASE_URL`. */
export function callbackRedirectUri(): string | null {
  return env.PUBLIC_API_BASE_URL
    ? `${env.PUBLIC_API_BASE_URL}${SILPO_CALLBACK_PATH}`
    : null;
}
