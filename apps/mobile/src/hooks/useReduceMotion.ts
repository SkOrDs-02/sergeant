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
    let mounted = true;
    let receivedChange = false;
    // Початковий запит може завершитися після нової події або після демонтажу.
    AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (mounted && !receivedChange) setReduceMotion(enabled);
      })
      .catch(() => {});

    // Listen for changes
    const subscription = AccessibilityInfo.addEventListener(
      "reduceMotionChanged",
      (enabled) => {
        if (!mounted) return;
        receivedChange = true;
        setReduceMotion(enabled);
      },
    );

    return () => {
      mounted = false;
      subscription.remove();
    };
  }, []);

  return reduceMotion;
}

export default useReduceMotion;
