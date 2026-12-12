/**
 * Payload-и одноразових нагадувань з чату (пуш у заданий момент).
 *
 * Окремий файл, а не `types.routine.ts`: це не звички Рутини, а серверні
 * нагадування (`/api/reminders`), і свій домен у чат-інструментів теж окремий.
 */

export interface SetOneTimeReminderAction {
  name: "set_one_time_reminder";
  input: {
    text: string;
    /** Місцевий час `YYYY-MM-DDTHH:mm` без пояса або ISO із поясом. */
    due_at: string;
  };
}

export interface OneTimeRemindersAction {
  name: "one_time_reminders";
  input: {
    action: "list" | "cancel";
    reminder_id?: string;
  };
}
