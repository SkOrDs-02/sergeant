import {
  useCallback,
  useEffect,
  type Dispatch,
  type SetStateAction,
} from "react";
import type { ToastApi } from "@shared/hooks/useToast";
import { messages } from "@shared/i18n/uk";
import {
  setReplySpeechFailureListener,
  setReplySpeechTimingListener,
  speakReply,
} from "../../lib/hubChatCloudSpeech";

/**
 * Озвучка відповіді чату: природний голос через сервер або голос пристрою
 * (вибір у `speakReply`), стан «говорю» і тост про вичерпаний денний запас.
 *
 * Тимчасово, на час порівняння провайдерів озвучки: після кожної відповіді,
 * озвученої явно вибраним провайдером (автоозвучка чи кнопка «Озвучити»),
 * тост каже, хто говорив і скільки минуло від запиту до звуку, а якщо
 * провайдер відмовив, то чому. Цей ефект
 * знімається разом із перемикачем провайдера в Налаштуваннях.
 */
export function useSpeakReply(
  toast: ToastApi,
  setSpeaking: Dispatch<SetStateAction<boolean>>,
): (text: string) => void {
  useEffect(() => {
    setReplySpeechTimingListener(({ provider, msToSound }) => {
      const name = messages.sergeant.cloudVoiceProviderNames[provider];
      const seconds = (msToSound / 1000).toFixed(1).replace(".", ",");
      toast.info(`${name}: ${seconds} с до звуку`);
    });
    setReplySpeechFailureListener(({ provider, reason }) => {
      const name = messages.sergeant.cloudVoiceProviderNames[provider];
      toast.info(`${name} не відповів, говорю голосом пристрою (${reason})`);
    });
    return () => {
      setReplySpeechTimingListener(null);
      setReplySpeechFailureListener(null);
    };
  }, [toast]);

  return useCallback(
    (text: string) => {
      speakReply(text, {
        onStart: () => setSpeaking(true),
        onEnd: () => setSpeaking(false),
        onCapHit: () => toast.info(messages.sergeant.cloudVoiceCapToast),
      });
    },
    [toast, setSpeaking],
  );
}
