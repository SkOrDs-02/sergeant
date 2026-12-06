/**
 * Last validated: 2026-12-06
 * Status: Active
 *
 * Підгрупа «Нагадування з чату» у сповіщеннях: активні разові нагадування
 * (`GET /api/reminders?status=pending`) зі скасуванням. Ставить їх чат
 * (`set_one_time_reminder`), тож тут лише перегляд і скасування.
 *
 * AI-CONTEXT: `push_ready` віддає лише відповідь на створення, у списку його
 * немає. Тому підказку «пуші вимкнено» береться з фактичної підписки пристрою
 * (`pushSubscribed`, передає `NotificationsSection`), а не з відповіді API.
 *
 * AI-CONTEXT: час показується за годинником пристрою (ADR-0078) через
 * `formatReminderWhen`, який і є точкою, де це зафіксовано.
 */
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  isApiError,
  type ChatReminderDto,
  type ChatReminderListResponse,
} from "@sergeant/api-client";
import { Button } from "@shared/components/ui/Button";
import { apiClient } from "@shared/api";
import { chatReminderKeys } from "@shared/lib/api/queryKeys";
import { formatReminderWhen } from "../lib/chatActions/chatReminderActions";
import { messages } from "@shared/i18n/uk";
import { SettingsSubGroup } from "./SettingsPrimitives";

const copy = messages.sergeant;
const PENDING = "pending" as const;

interface ChatRemindersSettingProps {
  /** Чи є на цьому пристрої жива push-підписка. */
  pushSubscribed: boolean;
}

function ReminderRow({
  reminder,
  busy,
  onCancel,
}: {
  reminder: ChatReminderDto;
  busy: boolean;
  onCancel: (id: string) => void;
}) {
  return (
    <li
      data-row
      className="flex items-center justify-between gap-3 py-2 border-b border-line/60"
    >
      <div className="min-w-0">
        <p className="text-style-label text-text break-words">
          {reminder.body}
        </p>
        <p className="text-style-caption text-muted mt-0.5">
          {formatReminderWhen(new Date(reminder.due_at))}
        </p>
      </div>
      <Button
        type="button"
        variant="text"
        size="sm"
        className="shrink-0 min-h-[44px] min-w-[44px]"
        disabled={busy}
        aria-label={`${copy.chatRemindersCancelAria} ${reminder.body}`}
        onClick={() => onCancel(reminder.id)}
      >
        {copy.chatRemindersCancel}
      </Button>
    </li>
  );
}

export function ChatRemindersSetting({
  pushSubscribed,
}: ChatRemindersSettingProps) {
  const queryClient = useQueryClient();
  const [cancelError, setCancelError] = useState<string | null>(null);
  const listKey = chatReminderKeys.list(PENDING);

  const query = useQuery({
    queryKey: listKey,
    queryFn: ({ signal }) =>
      apiClient.reminders.list({ status: PENDING }, { signal }),
  });

  const cancel = useMutation({
    mutationFn: (id: string) => apiClient.reminders.cancel(id),
    onMutate: async (id) => {
      setCancelError(null);
      await queryClient.cancelQueries({ queryKey: listKey });
      const previous =
        queryClient.getQueryData<ChatReminderListResponse>(listKey);
      if (previous) {
        queryClient.setQueryData<ChatReminderListResponse>(listKey, {
          reminders: previous.reminders.filter((r) => r.id !== id),
        });
      }
      return { previous };
    },
    onError: (_err, _id, context) => {
      if (context?.previous) {
        queryClient.setQueryData(listKey, context.previous);
      }
      setCancelError(copy.chatRemindersCancelError);
    },
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: chatReminderKeys.all }),
  });

  const reminders = query.data?.reminders ?? [];

  let body;
  if (query.isPending) {
    body = (
      <p className="text-style-caption text-subtle" aria-live="polite">
        {copy.chatRemindersLoading}
      </p>
    );
  } else if (isApiError(query.error) && query.error.status === 401) {
    // Гість без акаунта: нагадувань на сервері немає і бути не може, тож
    // помилка з «Повторити» тут збивала б з пантелику.
    body = (
      <p className="text-style-caption text-muted">{copy.nudgesAuthRequired}</p>
    );
  } else if (query.isError) {
    body = (
      <div className="flex items-center justify-between gap-3">
        <p className="text-style-caption text-danger-strong" role="alert">
          {copy.chatRemindersLoadError}
        </p>
        <Button
          type="button"
          variant="text"
          size="sm"
          className="shrink-0 min-h-[44px] min-w-[44px]"
          onClick={() => void query.refetch()}
        >
          {copy.chatRemindersRetry}
        </Button>
      </div>
    );
  } else if (reminders.length === 0) {
    body = (
      <p className="text-style-body text-muted">{copy.chatRemindersEmpty}</p>
    );
  } else {
    body = (
      <>
        <ul>
          {reminders.map((r) => (
            <ReminderRow
              key={r.id}
              reminder={r}
              busy={cancel.isPending && cancel.variables === r.id}
              onCancel={(id) => cancel.mutate(id)}
            />
          ))}
        </ul>
        {!pushSubscribed && (
          <p className="text-style-body text-warning-strong" aria-live="polite">
            {copy.chatRemindersPushOff}
          </p>
        )}
      </>
    );
  }

  return (
    <SettingsSubGroup variant="bounded" title={copy.chatRemindersTitle}>
      {body}
      {cancelError && (
        <p className="text-style-caption text-danger-strong" role="alert">
          {cancelError}
        </p>
      )}
    </SettingsSubGroup>
  );
}
