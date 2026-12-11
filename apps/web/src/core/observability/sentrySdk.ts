/**
 * @status Active
 * @owner @Skords-01
 */
// AI-DANGER: вузький фасад `@sentry/react` для динамічного `import()` у
// `sentry.ts`. Namespace-імпорт `await import("@sentry/react")` не
// тришейкається: у чанк `vendor-sentry` їхали Session Replay, Replay Canvas і
// User Feedback (~30 kB brotli), яких застосунок не вмикає. Іменовані
// реекспорти нижче дають Rolldown-у статичний список того, що реально
// потрібно. Новий виклик Sentry API додавай сюди, а не імпортом
// `@sentry/react` напряму, інакше чанк знову потягне весь SDK.
export {
  addBreadcrumb,
  browserTracingIntegration,
  captureException,
  init,
  setTag,
} from "@sentry/react";
