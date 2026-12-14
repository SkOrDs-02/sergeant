export type VoicePhase = "idle" | "starting" | "listening" | "uploading";

/** Що людина бачить біля мікрофона, поки голос у роботі. */
export function voiceStatusText(phase: VoicePhase, autoStop: boolean): string {
  switch (phase) {
    case "starting":
      return "Вмикаю мікрофон…";
    case "listening":
      return autoStop
        ? "Слухаю. Договориш, зупинюсь сам."
        : "Слухаю. Натисни ще раз, коли договориш.";
    case "uploading":
      return "Розпізнаю…";
    case "idle":
      return "";
  }
}

export function voicePhase(state: {
  starting?: boolean;
  listening: boolean;
  uploading?: boolean;
}): VoicePhase {
  if (state.listening) return "listening";
  if (state.uploading) return "uploading";
  if (state.starting) return "starting";
  return "idle";
}
