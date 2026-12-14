import {
  createHttpClient,
  type HttpClient,
  type HttpClientConfig,
} from "./httpClient";
import {
  createSyncV2Endpoints,
  type SyncV2Endpoints,
} from "./endpoints/syncV2";
import { createMeEndpoints, type MeEndpoints } from "./endpoints/me";
import { createCoachEndpoints, type CoachEndpoints } from "./endpoints/coach";
import { createChatEndpoints, type ChatEndpoints } from "./endpoints/chat";
import { createPushEndpoints, type PushEndpoints } from "./endpoints/push";
import {
  createNutritionEndpoints,
  type NutritionEndpoints,
} from "./endpoints/nutrition";
import {
  createBarcodeEndpoints,
  type BarcodeEndpoints,
} from "./endpoints/barcode";
import {
  createFoodSearchEndpoints,
  type FoodSearchEndpoints,
} from "./endpoints/foodSearch";
import {
  createMonoWebhookEndpoints,
  type MonoWebhookEndpoints,
} from "./endpoints/mono";
import {
  createPrivatEndpoints,
  type PrivatEndpoints,
} from "./endpoints/privat";
import {
  createWaitlistEndpoints,
  type WaitlistEndpoints,
} from "./endpoints/waitlist";
import {
  createFeedbackEndpoints,
  type FeedbackEndpoints,
} from "./endpoints/feedback";
import {
  createBillingEndpoints,
  type BillingEndpoints,
} from "./endpoints/billing";
import { createFinykEndpoints, type FinykEndpoints } from "./endpoints/finyk";
import {
  createWeeklyDigestEndpoints,
  type WeeklyDigestEndpoints,
} from "./endpoints/weeklyDigest";
import {
  createSpeechEndpoints,
  type SpeechEndpoints,
} from "./endpoints/speech";
import {
  createTranscribeEndpoints,
  type TranscribeEndpoints,
} from "./endpoints/transcribe";
import { createSilpoEndpoints, type SilpoEndpoints } from "./endpoints/silpo";
import {
  createRemindersEndpoints,
  type RemindersEndpoints,
} from "./endpoints/reminders";

export type ApiClientConfig = HttpClientConfig;

/**
 * Типізований API-клієнт для всіх публічних ендпоінтів Sergeant. Повертає
 * обʼєкт з `http` (низькорівневі методи) та набором модульних ендпоінтів
 * (`sync`, `coach`, `chat`, `push`, `nutrition`, `barcode`, `foodSearch`,
 * `monoWebhook`, `privat`, `weeklyDigest`, `transcribe`, `silpo`).
 *
 * Веб-додаток створює один інстанс на старті (див.
 * `apps/web/src/shared/api/client.ts`). RN-додаток зможе створити свій
 * інстанс з іншим `baseUrl` та `getToken`, що читає токен зі сховища.
 */
export interface ApiClient {
  http: HttpClient;
  me: MeEndpoints;
  syncV2: SyncV2Endpoints;
  coach: CoachEndpoints;
  chat: ChatEndpoints;
  push: PushEndpoints;
  nutrition: NutritionEndpoints;
  barcode: BarcodeEndpoints;
  foodSearch: FoodSearchEndpoints;
  monoWebhook: MonoWebhookEndpoints;
  privat: PrivatEndpoints;
  waitlist: WaitlistEndpoints;
  feedback: FeedbackEndpoints;
  billing: BillingEndpoints;
  finyk: FinykEndpoints;
  weeklyDigest: WeeklyDigestEndpoints;
  transcribe: TranscribeEndpoints;
  speech: SpeechEndpoints;
  silpo: SilpoEndpoints;
  reminders: RemindersEndpoints;
}

export function createApiClient(config: ApiClientConfig = {}): ApiClient {
  const http = createHttpClient(config);
  return {
    http,
    me: createMeEndpoints(http),
    syncV2: createSyncV2Endpoints(http),
    coach: createCoachEndpoints(http),
    chat: createChatEndpoints(http),
    push: createPushEndpoints(http),
    nutrition: createNutritionEndpoints(http),
    barcode: createBarcodeEndpoints(http),
    foodSearch: createFoodSearchEndpoints(http),
    monoWebhook: createMonoWebhookEndpoints(http),
    privat: createPrivatEndpoints(http),
    waitlist: createWaitlistEndpoints(http),
    feedback: createFeedbackEndpoints(http),
    billing: createBillingEndpoints(http),
    finyk: createFinykEndpoints(http),
    weeklyDigest: createWeeklyDigestEndpoints(http),
    transcribe: createTranscribeEndpoints(http),
    speech: createSpeechEndpoints(http),
    silpo: createSilpoEndpoints(http),
    reminders: createRemindersEndpoints(http),
  };
}
