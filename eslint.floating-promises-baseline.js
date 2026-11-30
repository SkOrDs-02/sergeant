// AI-GENERATED: node scripts/ci/check-floating-promises-baseline.mjs --bump
//
// Debt allowance for `@typescript-eslint/no-floating-promises`, wired in
// `eslint.type-aware.js`. Every file listed here already floats at least one
// promise; the rule is turned OFF for them so the gate blocks NEW offenders
// only. This list is a ratchet: it may shrink, never grow.
//
// Fixed a file? Run `node scripts/ci/check-floating-promises-baseline.mjs --bump`
// to drop it. The checker fails when an entry no longer needs the allowance,
// so a fixed file cannot quietly keep the rule disabled.
//
// Baseline captured 2026-11-29: 75 findings across 75 files.
// 2026-09-29: TrialBanner.tsx fixed and dropped (82 files).
// 2026-09-30: HubInsightsBlock.tsx no longer floats a promise (81 files).
// 2026-10-03: useFinykBackupSync.ts fixed (приймач ?sync= з navigate видалено, 80 files).
// 2026-10-03: useAppLock.ts: усі проміси мають .catch (79 files).
// 2026-10-09: ModuleChecklist.tsx видалено в PR1 редизайну (78 files).
export const floatingPromisesBaseline = [
  "apps/mobile/src/components/ui/ConfirmDialog.tsx",
  "apps/mobile/src/components/ui/SwipeToAction.tsx",
  "apps/mobile/src/core/ModuleErrorBoundary.tsx",
  "apps/mobile/src/core/dashboard/HubDashboard.tsx",
  "apps/mobile/src/core/dashboard/useCoachInsight.ts",
  "apps/mobile/src/core/dashboard/useWeeklyDigest.ts",
  "apps/mobile/src/core/hub/useChatSend.ts",
  "apps/mobile/src/core/syncEngine/applyPullOp.test.ts",
  "apps/mobile/src/lib/haptic.ts",
  "apps/mobile/src/lib/haptics.ts",
  "apps/server/src/lib/jobs/authMail.ts",
  "apps/server/src/lib/jobs/ftuxDrip.ts",
  "apps/server/src/lib/timing.test.ts",
  "apps/server/src/modules/ai-memory/ingestQueue.ts",
  "apps/server/src/modules/mono/backfill.ts",
  "apps/web/src/core/AssistantCataloguePage.collapse.test.tsx",
  "apps/web/src/core/PricingPage.tsx",
  "apps/web/src/core/app/HashRedirect.tsx",
  "apps/web/src/core/app/HubPage.tsx",
  "apps/web/src/core/app/RedirectTo.tsx",
  "apps/web/src/core/app/ShellDeepLinkBridge.tsx",
  "apps/web/src/core/app/useAppEffects.ts",
  "apps/web/src/core/app/useDemoCommands.ts",
  "apps/web/src/core/app/usePwaInstall.ts",
  "apps/web/src/core/billing/PaywallModal.tsx",
  "apps/web/src/core/errors/NotFoundPage.tsx",
  "apps/web/src/core/hooks/useHubNavigation.ts",
  "apps/web/src/core/hooks/useHubUIState.test.tsx",
  "apps/web/src/core/hooks/useHubUIState.ts",
  "apps/web/src/core/hub/HubChatOverlay.tsx",
  "apps/web/src/core/hub/HubChatPage.tsx",
  "apps/web/src/core/hub/HubSettingsPage.tsx",
  "apps/web/src/core/hub/chat/useChatSend.ts",
  "apps/web/src/core/hub/search/useSearchEngine.test.tsx",
  "apps/web/src/core/hub/search/useSearchEngine.ts",
  "apps/web/src/core/hub/useFinykHubPreview.ts",
  "apps/web/src/core/insights/useCoachInsight.ts",
  "apps/web/src/core/insights/useWeeklyDigest.ts",
  "apps/web/src/core/observability/PageviewTracker.test.tsx",
  "apps/web/src/core/observability/RouteChangeTracker.test.tsx",
  "apps/web/src/core/observability/webVitals.ts",
  "apps/web/src/core/onboarding/route.tsx",
  "apps/web/src/core/profile/DangerZoneSection.tsx",
  "apps/web/src/core/profile/ProfilePage.tsx",
  "apps/web/src/core/profile/SessionsSection.tsx",
  "apps/web/src/core/security/AppLock.tsx",
  "apps/web/src/core/settings/FinykWebhookServiceSection.tsx",
  "apps/web/src/core/settings/NutritionSection.tsx",
  "apps/web/src/core/settings/PlanSection.tsx",
  "apps/web/src/core/whatsNew/WhatsNewModal.tsx",
  "apps/web/src/main.tsx",
  "apps/web/src/modules/finyk/components/FinykInsightsBlock.tsx",
  "apps/web/src/modules/finyk/hooks/useFinykRoute.ts",
  "apps/web/src/modules/finyk/hooks/useMonoBackfillProgress.ts",
  "apps/web/src/modules/finyk/hooks/useMonoTokenMigration.ts",
  "apps/web/src/modules/finyk/hooks/useMonobankWebhook.ts",
  "apps/web/src/modules/fizruk/hooks/useFizrukRoute.ts",
  "apps/web/src/modules/fizruk/hooks/useWorkoutsLifecycle.test.tsx",
  "apps/web/src/modules/fizruk/hooks/useWorkoutsOrchestrator.extra.test.tsx",
  "apps/web/src/modules/nutrition/components/BarcodeScanner.tsx",
  "apps/web/src/modules/nutrition/components/MealRow.tsx",
  "apps/web/src/modules/nutrition/hooks/useNutritionLog.ts",
  "apps/web/src/modules/nutrition/hooks/useNutritionRemoteActions.extra.test.tsx",
  "apps/web/src/modules/nutrition/hooks/useNutritionRoute.ts",
  "apps/web/src/modules/routine/hooks/useRoutineReminders.ts",
  "apps/web/src/modules/routine/hooks/useRoutineRoute.ts",
  "apps/web/src/modules/routine/useRoutineAppState.ts",
  "apps/web/src/pages/strategy/StrategyPage.tsx",
  "apps/web/src/shared/components/ui/CelebrationModal.test.tsx",
  "apps/web/src/shared/components/ui/Popover.tsx",
  "apps/web/src/shared/hooks/useHaptic.test.ts",
  "apps/web/src/shared/hooks/usePullToRefresh.test.tsx",
  "apps/web/src/shared/hooks/usePushNotifications.ts",
  "apps/web/src/shared/hooks/useToast.test.tsx",
  "apps/web/src/shared/i18n/useLocale.test.ts",
];
