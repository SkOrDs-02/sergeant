/**
 * useReduceMotion — respects user's "Reduce Motion" accessibility preference.
 *
 * Returns true when the user has enabled "Reduce Motion" in system settings.
 * Use this to disable animations, transitions, and auto-playing content.
 *
 * @example
 * ```tsx
 * function AnimatedComponent() {
 *   const reduceMotion = useReduceMotion();
 *
 *   return (
 *     <Animated.View
 *       style={reduceMotion ? {} : animatedStyle}
 *     >
 *       {children}
 *     </Animated.View>
 *   );
 * }
 * ```
 */
import { useEffect, useState } from "react";
import { AccessibilityInfo } from "react-native";

/**
 * Hook that returns whether the user prefers reduced motion.
 * Syncs with system accessibility settings.
 */
export function useReduceMotion(): boolean {
  const [reduceMotion, setReduceMotion] = useState(false);

  useEffect(() => {
    let shouldUseInitialValue = true;
    // Подія налаштування новіша за початковий знімок, навіть якщо
    // нативне читання знімка завершується після події.
    const subscription = AccessibilityInfo.addEventListener(
      "reduceMotionChanged",
      (enabled) => {
        shouldUseInitialValue = false;
        setReduceMotion(enabled);
      },
    );
    AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (shouldUseInitialValue) setReduceMotion(enabled);
      })
      .catch(() => {});

    return () => {
      shouldUseInitialValue = false;
      subscription.remove();
    };
  }, []);

  return reduceMotion;
}

export default useReduceMotion;
