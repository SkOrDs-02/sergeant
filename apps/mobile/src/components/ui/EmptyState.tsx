/**
 * Sergeant Design System — EmptyState (React Native)
 *
 * Mobile port of the web `EmptyState` component for displaying
 * friendly, informative empty states when no data is available.
 *
 * @see apps/web/src/shared/components/ui/EmptyState.tsx — canonical source
 *
 * Features:
 * - Optional icon entrance animation
 * - Icon container with subtle background
 * - Optional action button
 * - Compact variant for inline/nested usage
 * - Respects reduced motion preferences
 */

import * as Haptics from "expo-haptics";
import type { LucideIcon } from "lucide-react-native";
import { useEffect, useState } from "react";
import {
  AccessibilityInfo,
  Animated,
  Pressable,
  Text,
  View,
} from "react-native";

import { colors } from "@/theme";

export interface EmptyStateAction {
  label: string;
  onPress: () => void;
  variant?: "primary" | "secondary";
}

export interface EmptyStateProps {
  /** Lucide icon component to display */
  icon?: LucideIcon;
  /** Main title text */
  title?: string;
  /** Description text below title */
  description?: string;
  /** Action button configuration */
  action?: EmptyStateAction;
  /** Additional classes for the container */
  className?: string;
  /** Use compact sizing for inline contexts */
  compact?: boolean;
  /** Disable entry animation */
  disableAnimation?: boolean;
  /** Custom icon color (defaults to muted) */
  iconColor?: string;
}

function cx(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(" ");
}

function useReduceMotion(): boolean | null {
  const [reduceMotion, setReduceMotion] = useState<boolean | null>(null);

  useEffect(() => {
    let active = true;
    let preferenceChanged = false;
    const sub = AccessibilityInfo.addEventListener(
      "reduceMotionChanged",
      (enabled) => {
        preferenceChanged = true;
        setReduceMotion(enabled);
      },
    );

    AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (active && !preferenceChanged) setReduceMotion(enabled);
      })
      .catch(() => {});

    return () => {
      active = false;
      sub.remove();
    };
  }, []);

  return reduceMotion;
}

export function EmptyState({
  icon: IconComponent,
  title,
  description,
  action,
  className,
  compact = false,
  disableAnimation = false,
  iconColor, // uses the muted text colour by default
}: EmptyStateProps) {
  const reduceMotion = useReduceMotion();
  const shouldAnimate =
    Boolean(IconComponent) && !disableAnimation && reduceMotion === false;
  // `MobileColor` exposes `textMuted`, not `subtle` — see
  // `packages/design-tokens/mobile.d.ts`.
  const resolvedIconColor = iconColor ?? colors.textMuted;

  const [iconScale] = useState(() => new Animated.Value(1));

  useEffect(() => {
    if (!shouldAnimate) return;

    // Text and actions already render at full opacity.
    iconScale.setValue(1);
    const animation = Animated.sequence([
      Animated.spring(iconScale, {
        toValue: 1.06,
        useNativeDriver: true,
        damping: 20,
        stiffness: 120,
      }),
      Animated.spring(iconScale, {
        toValue: 1,
        useNativeDriver: true,
        damping: 20,
        stiffness: 120,
      }),
    ]);
    animation.start();
    return () => animation.stop();
  }, [shouldAnimate, iconScale]);

  const handleActionPress = () => {
    if (action?.onPress) {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      action.onPress();
    }
  };

  return (
    <View
      className={cx(
        "flex items-center justify-center",
        compact ? "py-6 px-4 gap-2" : "py-12 px-6 gap-3",
        className,
      )}
    >
      {IconComponent && (
        <Animated.View
          style={
            shouldAnimate ? { transform: [{ scale: iconScale }] } : undefined
          }
        >
          <View
            className={cx(
              "items-center justify-center rounded-2xl bg-surface-muted border border-line",
              compact ? "w-12 h-12" : "w-16 h-16",
            )}
          >
            <IconComponent
              size={compact ? 24 : 32}
              color={resolvedIconColor}
              strokeWidth={1.5}
            />
          </View>
        </Animated.View>
      )}

      {title && (
        <Text
          className={cx(
            "font-semibold text-fg text-center",
            compact ? "text-sm" : "text-base",
          )}
        >
          {title}
        </Text>
      )}

      {description && (
        <Text
          className={cx(
            "text-fg-muted text-center leading-relaxed max-w-xs",
            compact ? "text-xs" : "text-sm",
          )}
        >
          {description}
        </Text>
      )}

      {action && (
        <View className="mt-2">
          <Pressable
            onPress={handleActionPress}
            accessibilityRole="button"
            accessibilityLabel={action.label}
            className={cx(
              "px-5 py-2.5 rounded-xl active:scale-95",
              action.variant === "secondary"
                ? "bg-surface-muted border border-line"
                : "bg-brand",
            )}
          >
            <Text
              className={cx(
                "font-semibold text-sm",
                action.variant === "secondary" ? "text-fg" : "text-white",
              )}
            >
              {action.label}
            </Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

/**
 * Pre-configured empty states for common scenarios
 */
export function NoDataEmptyState({
  title = "Немає даних",
  description = "Тут поки що порожньо. Додай перший запис.",
  ...props
}: Omit<EmptyStateProps, "title" | "description"> & {
  title?: string;
  description?: string;
}) {
  return <EmptyState title={title} description={description} {...props} />;
}

export function ErrorEmptyState({
  title = "Щось пішло не так",
  description = "Спробуй оновити сторінку або повторити пізніше.",
  onRetry,
  ...props
}: Omit<EmptyStateProps, "title" | "description" | "action"> & {
  title?: string;
  description?: string;
  onRetry?: () => void;
}) {
  return (
    <EmptyState
      title={title}
      description={description}
      action={
        onRetry ? { label: "Спробувати знову", onPress: onRetry } : undefined
      }
      {...props}
    />
  );
}

export function SearchEmptyState({
  query,
  onClear,
  ...props
}: Omit<EmptyStateProps, "title" | "description" | "action"> & {
  query?: string;
  onClear?: () => void;
}) {
  return (
    <EmptyState
      title="Нічого не знайшов"
      description={
        query
          ? `За запитом "${query}" нічого не знайдено. Спробуй інший запит.`
          : "Спробуй змінити параметри пошуку."
      }
      action={
        onClear
          ? { label: "Очистити пошук", onPress: onClear, variant: "secondary" }
          : undefined
      }
      {...props}
    />
  );
}
