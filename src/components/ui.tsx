import React, { memo, useCallback, useEffect, useId, useMemo, useState } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Animated,
  Easing,
  KeyboardAvoidingView,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  StyleSheet,
  View,
  type DimensionValue,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import Svg, {
  Circle,
  Defs,
  LinearGradient,
  Path,
  RadialGradient,
  Rect,
  Stop,
} from 'react-native-svg';
import { RADIUS, SPACE, textOn, type Theme, useTheme, withAlpha } from '../theme';
import { hapticSelection } from '../app/haptics';
import { Text } from './AppText';
import { useReducedMotion } from './menuBackgroundShared';

// ---------------------------------------------------------------------------
// Icons
// ---------------------------------------------------------------------------

export type IconName =
  | 'home'
  | 'roster'
  | 'user'
  | 'users'
  | 'trade'
  | 'league'
  | 'settings'
  | 'help'
  | 'close'
  | 'chevron-down'
  | 'chevron-right'
  | 'chevron-left'
  | 'trophy'
  | 'lock'
  | 'bolt'
  | 'star'
  | 'star-filled'
  | 'alert'
  | 'info'
  | 'trash'
  | 'sun'
  | 'moon'
  | 'contrast'
  | 'sync'
  | 'share'
  | 'download'
  | 'search'
  | 'qr'
  | 'check';

interface IconProps {
  name: IconName;
  size?: number;
  /** Defaults to the theme body text color. */
  color?: string;
}

/** Single-color line icons drawn with react-native-svg. */
export const Icon = memo(function Icon({ name, size = 20, color }: IconProps) {
  const { theme } = useTheme();
  const stroke = color ?? theme.textBody;
  const common = {
    fill: 'none',
    stroke,
    strokeWidth: 1.9,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };

  let body: React.ReactNode;
  switch (name) {
    case 'home':
      body = (
        <>
          <Path d="M3.5 10.5 12 3.5l8.5 7" {...common} />
          <Path d="M5.5 9.5V20h13V9.5" {...common} />
          <Path d="M9.5 20v-5.5h5V20" {...common} />
        </>
      );
      break;
    case 'roster':
      body = (
        <>
          <Circle cx="9" cy="8" r="3.2" {...common} />
          <Path d="M3 20c0-3.1 2.5-5.2 6-5.2s6 2.1 6 5.2" {...common} />
          <Path d="M16 5.2a3 3 0 0 1 0 5.7" {...common} />
          <Path d="M17.5 15.1c2.3.6 3.5 2.3 3.5 4.9" {...common} />
        </>
      );
      break;
    case 'user':
      body = (
        <>
          <Circle cx="12" cy="8" r="3.4" {...common} />
          <Path d="M5 20c0-3.4 3.1-5.6 7-5.6s7 2.2 7 5.6" {...common} />
        </>
      );
      break;
    case 'users':
      body = (
        <>
          <Circle cx="9" cy="8.5" r="3" {...common} />
          <Path d="M3 19.5c0-3 2.5-4.9 6-4.9s6 1.9 6 4.9" {...common} />
          <Circle cx="17" cy="9.5" r="2.4" {...common} />
          <Path d="M16.6 14.9c2.6.3 4.4 2 4.4 4.6" {...common} />
        </>
      );
      break;
    case 'trade':
      body = (
        <>
          <Path d="M4 7h14" {...common} />
          <Path d="m14 3 4 4-4 4" {...common} />
          <Path d="M20 17H6" {...common} />
          <Path d="m10 13-4 4 4 4" {...common} />
        </>
      );
      break;
    case 'league':
      body = (
        <>
          <Path d="M8 4h8v5a4 4 0 0 1-8 0V4Z" {...common} />
          <Path d="M8 5.5H5v1.5a3 3 0 0 0 3 3" {...common} />
          <Path d="M16 5.5h3V7a3 3 0 0 1-3 3" {...common} />
          <Path d="M12 13v4" {...common} />
          <Path d="M8.5 20.5h7" {...common} />
          <Path d="M9 17h6v3.5H9z" {...common} />
        </>
      );
      break;
    case 'settings':
      body = (
        <>
          <Path
            d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"
            {...common}
          />
          <Circle cx="12" cy="12" r="3" {...common} />
        </>
      );
      break;
    case 'help':
      body = (
        <>
          <Circle cx="12" cy="12" r="9" {...common} />
          <Path d="M9.4 9.2a2.7 2.7 0 0 1 5.2.9c0 1.8-2.5 2.1-2.5 3.7" {...common} />
          <Circle cx="12" cy="17.2" r="0.9" fill={stroke} stroke="none" />
        </>
      );
      break;
    case 'close':
      body = (
        <>
          <Path d="m6 6 12 12" {...common} />
          <Path d="M18 6 6 18" {...common} />
        </>
      );
      break;
    case 'chevron-down':
      body = <Path d="m6 9 6 6 6-6" {...common} />;
      break;
    case 'chevron-right':
      body = <Path d="m9 6 6 6-6 6" {...common} />;
      break;
    case 'chevron-left':
      body = <Path d="m15 6-6 6 6 6" {...common} />;
      break;
    case 'trophy':
      body = (
        <>
          <Path d="M8 21h8" {...common} />
          <Path d="M12 17v4" {...common} />
          <Path d="M7 4h10v5a5 5 0 0 1-10 0V4Z" {...common} />
          <Path d="M7 6H4v1a3 3 0 0 0 3 3" {...common} />
          <Path d="M17 6h3v1a3 3 0 0 1-3 3" {...common} />
        </>
      );
      break;
    case 'lock':
      body = (
        <>
          <Rect x="5" y="11" width="14" height="10" rx="2" {...common} />
          <Path d="M8 11V7.5a4 4 0 0 1 8 0V11" {...common} />
        </>
      );
      break;
    case 'bolt':
      body = <Path d="M13 2.5 5 13.5h6l-1 8 9-11.5h-6.5L13 2.5Z" {...common} />;
      break;
    case 'star':
      body = (
        <Path
          d="m12 3.2 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17.2 6.6 20l1-6.1L3.2 9.7l6.1-.9L12 3.2Z"
          {...common}
        />
      );
      break;
    case 'star-filled':
      body = (
        <Path
          d="m12 3.2 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17.2 6.6 20l1-6.1L3.2 9.7l6.1-.9L12 3.2Z"
          fill={stroke}
          stroke={stroke}
          strokeWidth={1.9}
          strokeLinejoin="round"
        />
      );
      break;
    case 'alert':
      body = (
        <>
          <Path d="M12 3.5 22 20H2L12 3.5Z" {...common} />
          <Path d="M12 9.5v4.5" {...common} />
          <Circle cx="12" cy="17" r="0.9" fill={stroke} stroke="none" />
        </>
      );
      break;
    case 'trash':
      body = (
        <>
          <Path d="M4 7h16" {...common} />
          <Path d="M9.5 7V4.8A1.3 1.3 0 0 1 10.8 3.5h2.4a1.3 1.3 0 0 1 1.3 1.3V7" {...common} />
          <Path d="M6.5 7 7.4 20a1.5 1.5 0 0 0 1.5 1.4h6.2a1.5 1.5 0 0 0 1.5-1.4L17.5 7" {...common} />
          <Path d="M10 11v6M14 11v6" {...common} />
        </>
      );
      break;
    case 'info':
      body = (
        <>
          <Circle cx="12" cy="12" r="9" {...common} />
          <Path d="M12 11v6" {...common} />
          <Circle cx="12" cy="7.4" r="0.9" fill={stroke} stroke="none" />
        </>
      );
      break;
    case 'sun':
      body = (
        <>
          <Circle cx="12" cy="12" r="4.2" {...common} />
          <Path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2" {...common} />
          <Path
            d="m5.3 5.3 1.6 1.6M17.1 17.1l1.6 1.6M18.7 5.3l-1.6 1.6M6.9 17.1l-1.6 1.6"
            {...common}
          />
        </>
      );
      break;
    case 'moon':
      body = <Path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11Z" {...common} />;
      break;
    case 'contrast':
      body = (
        <>
          <Circle cx="12" cy="12" r="9" {...common} />
          <Path d="M12 3a9 9 0 0 1 0 18V3Z" fill={stroke} stroke="none" />
        </>
      );
      break;
    case 'sync':
      body = (
        <>
          <Path d="M20 12a8 8 0 1 1-2.3-5.6" {...common} />
          <Path d="M20 3.5V8h-4.5" {...common} />
          <Path d="M4 12a8 8 0 1 0 2.3 5.6" {...common} />
          <Path d="M4 20.5V16h4.5" {...common} />
        </>
      );
      break;
    case 'share':
      body = (
        <>
          <Circle cx="6" cy="12" r="2.6" {...common} />
          <Circle cx="17.5" cy="5.5" r="2.6" {...common} />
          <Circle cx="17.5" cy="18.5" r="2.6" {...common} />
          <Path d="m8.4 10.9 7-4M8.4 13.1l7 4" {...common} />
        </>
      );
      break;
    case 'download':
      body = (
        <>
          <Path d="M12 4v10.5" {...common} />
          <Path d="m7.5 10 4.5 4.5L16.5 10" {...common} />
          <Path d="M5 19.5h14" {...common} />
        </>
      );
      break;
    case 'search':
      body = (
        <>
          <Circle cx="10.5" cy="10.5" r="6.5" {...common} />
          <Path d="m15.5 15.5 5 5" {...common} />
        </>
      );
      break;
    case 'qr':
      body = (
        <>
          <Rect x="4" y="4" width="6.5" height="6.5" rx="1" {...common} />
          <Rect x="13.5" y="4" width="6.5" height="6.5" rx="1" {...common} />
          <Rect x="4" y="13.5" width="6.5" height="6.5" rx="1" {...common} />
          <Path d="M14 14h2.5v2.5H14zM18 18h2v2h-2zM14 19h2v1.5h-2zM19 14h1.5v2H19z" {...common} />
        </>
      );
      break;
    case 'check':
      body = <Path d="m5 12.5 4.5 4.5L19 7.5" {...common} />;
      break;
  }

  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      {body}
    </Svg>
  );
});

// ---------------------------------------------------------------------------
// Card / SectionLabel
// ---------------------------------------------------------------------------

interface CardProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  padded?: boolean;
}

/** Standard card surface: card background, 12 radius, border, 12 padding. */
export function Card({ children, style, padded = true }: CardProps) {
  const { theme, compact } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  return (
    <View style={[styles.card, compact && styles.cardCompact, !padded && styles.cardFlush, style]}>
      {children}
    </View>
  );
}

interface SectionLabelProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}

/** Small uppercase section heading with a short accent bar, used in cards. */
export function SectionLabel({ children, style }: SectionLabelProps) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  return (
    <View style={[styles.sectionLabelRow, style]}>
      <View style={styles.sectionLabelBar} />
      <Text style={styles.sectionLabel}>{children}</Text>
    </View>
  );
}

// ---------------------------------------------------------------------------
// EmptyState
// ---------------------------------------------------------------------------

interface EmptyStateProps {
  icon?: IconName;
  title: React.ReactNode;
  hint?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}

/** Muted icon mark plus short copy for empty lists and placeholders. */
export function EmptyState({ icon = 'info', title, hint, style }: EmptyStateProps) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  return (
    <View style={[styles.emptyState, style]}>
      <View style={styles.emptyMark}>
        <Icon name={icon} size={26} color={theme.goldLight} />
      </View>
      <Text style={styles.emptyTitle}>{title}</Text>
      {hint ? <Text style={styles.emptyHint}>{hint}</Text> : null}
    </View>
  );
}

// ---------------------------------------------------------------------------
// PressableScale
// ---------------------------------------------------------------------------

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

interface PressableScaleProps
  extends Omit<React.ComponentProps<typeof Pressable>, 'style' | 'children'> {
  style?: StyleProp<ViewStyle>;
  pressedStyle?: StyleProp<ViewStyle>;
  pressedScale?: number;
  children?: React.ReactNode;
}

/** Pressable that shrinks slightly on press and springs back. */
export function PressableScale({
  style,
  pressedStyle,
  pressedScale = 0.97,
  children,
  disabled,
  onPressIn,
  onPressOut,
  ...rest
}: PressableScaleProps) {
  const reduced = useReducedMotion();
  const [scale] = useState(() => new Animated.Value(1));
  const [pressed, setPressed] = useState(false);

  useEffect(() => {
    if (reduced) scale.setValue(1);
  }, [reduced, scale]);

  const springTo = (value: number) => {
    if (reduced || disabled) {
      scale.setValue(1);
      return;
    }
    Animated.spring(scale, {
      toValue: value,
      speed: 40,
      bounciness: 0,
      useNativeDriver: true,
    }).start();
  };

  return (
    <AnimatedPressable
      {...rest}
      disabled={disabled}
      onPressIn={(event) => {
        setPressed(true);
        springTo(pressedScale);
        onPressIn?.(event);
      }}
      onPressOut={(event) => {
        setPressed(false);
        springTo(1);
        onPressOut?.(event);
      }}
      style={[style, pressed && pressedStyle, { transform: [{ scale }] }]}
    >
      {children}
    </AnimatedPressable>
  );
}

// ---------------------------------------------------------------------------
// Chip
// ---------------------------------------------------------------------------

interface ChipProps {
  label: string;
  active?: boolean;
  onPress: () => void;
  disabled?: boolean;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
  /** Optional count bubble on the right (e.g. unread news). */
  badge?: string | number;
  icon?: IconName;
}

/** Pill-shaped toggle chip. Active chips use the accent tint. */
export function Chip({
  label,
  active = false,
  onPress,
  disabled = false,
  accessibilityLabel,
  style,
  textStyle,
  badge,
  icon,
}: ChipProps) {
  const { theme, compact } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const tint = active ? theme.accentText : theme.textBody;
  return (
    <PressableScale
      style={[
        styles.chip,
        compact && styles.chipCompact,
        active && styles.chipActive,
        disabled && styles.disabled,
        style,
      ]}
      pressedStyle={styles.pressed}
      onPress={() => {
        hapticSelection();
        onPress();
      }}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ selected: active, disabled }}
    >
      {icon && <Icon name={icon} size={15} color={tint} />}
      <Text style={[styles.chipText, active && styles.chipTextActive, textStyle]}>{label}</Text>
      {badge !== undefined && badge !== 0 && (
        <View style={styles.chipBadge}>
          <Text style={styles.chipBadgeText}>{badge}</Text>
        </View>
      )}
    </PressableScale>
  );
}

// ---------------------------------------------------------------------------
// Button / IconButton
// ---------------------------------------------------------------------------

type ButtonVariant = 'primary' | 'secondary' | 'success' | 'ghost';

interface ButtonProps {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  disabled?: boolean;
  /** Shows a spinner beside the label while an action runs. */
  loading?: boolean;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
  icon?: IconName;
}

/** Full-size action button with shared height, radius and label style. */
export function Button({
  label,
  onPress,
  variant = 'primary',
  disabled = false,
  loading = false,
  accessibilityLabel,
  style,
  textStyle,
  icon,
}: ButtonProps) {
  const { theme, compact } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const fill =
    variant === 'primary'
      ? theme.accent
      : variant === 'success'
        ? theme.success
        : variant === 'secondary'
          ? theme.inset
          : 'transparent';
  const foreground =
    variant === 'primary'
      ? theme.onAccent
      : variant === 'success'
        ? textOn(theme.success)
        : variant === 'ghost'
          ? theme.accentText
          : theme.text;
  const borderColor =
    variant === 'secondary' ? theme.border : variant === 'ghost' ? theme.border : 'transparent';
  return (
    <PressableScale
      style={[
        styles.button,
        compact && styles.buttonCompact,
        { backgroundColor: fill, borderColor },
        variant === 'secondary' && styles.buttonOutline,
        disabled && styles.disabled,
        style,
      ]}
      pressedStyle={styles.pressed}
      onPress={() => {
        hapticSelection();
        onPress();
      }}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled, busy: loading }}
    >
      {loading ? (
        <ActivityIndicator size="small" color={foreground} />
      ) : (
        icon && <Icon name={icon} size={17} color={foreground} />
      )}
      <Text style={[styles.buttonText, { color: foreground }, textStyle]}>{label}</Text>
    </PressableScale>
  );
}

interface IconButtonProps {
  icon: IconName;
  onPress: () => void;
  accessibilityLabel: string;
  size?: number;
  color?: string;
  /** Icon color while pressed; keeps a quiet default color until pressed. */
  pressedColor?: string;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}

/** 44×44 themed icon button (header actions, close, help, etc.). */
export function IconButton({
  icon,
  onPress,
  accessibilityLabel,
  size = 20,
  color,
  pressedColor,
  disabled = false,
  style,
}: IconButtonProps) {
  const { theme, compact } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const [pressed, setPressed] = useState(false);
  return (
    <PressableScale
      style={[styles.iconBtn, compact && styles.iconBtnCompact, disabled && styles.disabled, style]}
      pressedStyle={styles.pressed}
      onPress={() => {
        hapticSelection();
        onPress();
      }}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      hitSlop={4}
    >
      <Icon
        name={icon}
        size={size}
        color={pressed && pressedColor ? pressedColor : color ?? theme.textBody}
      />
    </PressableScale>
  );
}

// ---------------------------------------------------------------------------
// ModalShell
// ---------------------------------------------------------------------------

type ModalAnimation = 'slide' | 'fade' | 'none';

interface ModalShellProps {
  visible: boolean;
  /** String titles use the shared title style; pass a node for custom headers. */
  title: React.ReactNode;
  onClose: () => void;
  children: React.ReactNode;
  closeLabel?: string;
  animationType?: ModalAnimation;
  maxHeight?: DimensionValue;
  showClose?: boolean;
  cardStyle?: StyleProp<ViewStyle>;
  headerStyle?: StyleProp<ViewStyle>;
  /** 'sheet' slides the card up from the bottom with a grab handle. */
  variant?: 'center' | 'sheet';
}

/**
 * Shared modal frame: themed overlay, backdrop tap to close, bordered card,
 * 14 radius, header row and a Close button with a large touch area.
 */
export function ModalShell({
  visible,
  title,
  onClose,
  children,
  closeLabel,
  animationType,
  maxHeight = '88%',
  showClose = true,
  cardStyle,
  headerStyle,
  variant = 'center',
}: ModalShellProps) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const reduced = useReducedMotion();
  const label = closeLabel ?? (typeof title === 'string' ? `Close ${title}` : 'Close');
  const isSheet = variant === 'sheet';
  // Center dialogs fade in; bottom sheets slide up.
  const resolvedAnimation = animationType ?? (isSheet ? 'slide' : 'fade');
  const [translateY] = useState(() => new Animated.Value(0));
  const [sheetHeight, setSheetHeight] = useState(420);

  useEffect(() => {
    translateY.setValue(0);
  }, [visible, translateY]);

  const animateClose = useCallback(() => {
    if (!isSheet) {
      onClose();
      return;
    }
    if (reduced) {
      translateY.setValue(0);
      onClose();
      return;
    }
    Animated.timing(translateY, {
      toValue: Math.max(sheetHeight, 300),
      duration: 190,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start(() => {
      translateY.setValue(0);
      onClose();
    });
  }, [isSheet, reduced, translateY, sheetHeight, onClose]);
  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_, gesture) =>
          isSheet && gesture.dy > 5 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
        onPanResponderMove: (_, gesture) => {
          if (!isSheet) return;
          translateY.setValue(gesture.dy > 0 ? gesture.dy : gesture.dy * 0.15);
        },
        onPanResponderRelease: (_, gesture) => {
          if (!isSheet) return;
          const shouldClose = gesture.dy > 80 || gesture.vy > 0.8;
          if (shouldClose) {
            animateClose();
            return;
          }
          if (reduced) {
            translateY.setValue(0);
            return;
          }
          Animated.spring(translateY, {
            toValue: 0,
            friction: 7,
            tension: 80,
            useNativeDriver: true,
          }).start();
        },
        onPanResponderTerminate: () => {
          if (isSheet && !reduced) {
            Animated.spring(translateY, {
              toValue: 0,
              friction: 7,
              tension: 80,
              useNativeDriver: true,
            }).start();
          } else {
            translateY.setValue(0);
          }
        },
        onPanResponderTerminationRequest: () => true,
      }),
    [isSheet, reduced, translateY, animateClose]
  );

  const backdropOpacity = translateY.interpolate({
    inputRange: [0, 320],
    outputRange: [1, 0],
    extrapolate: 'clamp',
  });

  return (
    <Modal
      visible={visible}
      animationType={resolvedAnimation}
      transparent
      onRequestClose={animateClose}
    >
      {/* iOS modals don't resize for the keyboard — pad the overlay so inputs
          near the bottom stay reachable. Android relies on adjustResize. */}
      <KeyboardAvoidingView
        style={styles.kavWrap}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
      <View
        style={[styles.modalOverlay, isSheet && styles.modalOverlaySheet]}
        importantForAccessibility="yes"
      >
        <Animated.View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: theme.overlayHeavy, opacity: backdropOpacity },
          ]}
        />
        {/* Backdrop is a sibling behind the card, so it never wraps a
            ScrollView (a Pressable parent can block touch-drag scrolling on
            Android). */}
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={animateClose}
          accessibilityLabel={`${label} backdrop`}
          importantForAccessibility="no"
          accessibilityElementsHidden
        />
        <Animated.View
          style={[
            styles.modalCard,
            isSheet && styles.modalCardSheet,
            { maxHeight },
            cardStyle,
            isSheet && { transform: [{ translateY }] },
          ]}
          onLayout={(event) => {
            const next = event.nativeEvent.layout.height;
            if (Math.abs(next - sheetHeight) > 0.5) setSheetHeight(next);
          }}
          accessibilityViewIsModal
          importantForAccessibility="yes"
        >
          {isSheet && (
            <View style={styles.sheetDragArea} {...panResponder.panHandlers}>
              <View style={styles.sheetHandle} />
            </View>
          )}
          <View
            style={[styles.modalHeader, headerStyle]}
            {...(isSheet ? panResponder.panHandlers : {})}
          >
            <View style={styles.modalTitleWrap}>
              {typeof title === 'string' ? (
                <Text style={styles.modalTitle} numberOfLines={2}>
                  {title}
                </Text>
              ) : (
                title
              )}
            </View>
            {showClose && (
              <Pressable
                onPress={animateClose}
                accessibilityRole="button"
                accessibilityLabel={label}
                hitSlop={10}
                style={({ pressed }) => [styles.modalClose, pressed && styles.pressed]}
              >
                <Text style={styles.modalCloseText}>Close</Text>
              </Pressable>
            )}
          </View>
          {children}
        </Animated.View>
      </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Skeleton
// ---------------------------------------------------------------------------

interface SkeletonProps {
  rows?: number;
  style?: StyleProp<ViewStyle>;
}

/** Pulsing placeholder rows with a moving shimmer while content loads. */
export function Skeleton({ rows = 4, style }: SkeletonProps) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const [opacity] = useState(() => new Animated.Value(0.35));
  const [shimmer] = useState(() => new Animated.Value(0));
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    let stopped = false;
    let loop: Animated.CompositeAnimation | null = null;
    let shimmerLoop: Animated.CompositeAnimation | null = null;
    const run = () => {
      loop = Animated.loop(
        Animated.sequence([
          Animated.timing(opacity, { toValue: 0.8, duration: 650, useNativeDriver: true }),
          Animated.timing(opacity, { toValue: 0.35, duration: 650, useNativeDriver: true }),
        ])
      );
      loop.start();
      shimmer.setValue(0);
      shimmerLoop = Animated.loop(
        Animated.timing(shimmer, {
          toValue: 1,
          duration: 1400,
          easing: Easing.linear,
          useNativeDriver: true,
        })
      );
      shimmerLoop.start();
    };
    AccessibilityInfo.isReduceMotionEnabled()
      .then((value) => {
        if (stopped) return;
        if (value) {
          setReduced(true);
          opacity.setValue(0.55);
        } else {
          run();
        }
      })
      .catch(() => {
        if (!stopped) run();
      });
    return () => {
      stopped = true;
      loop?.stop();
      shimmerLoop?.stop();
    };
  }, [opacity, shimmer]);
  const shimmerX = shimmer.interpolate({
    inputRange: [0, 1],
    outputRange: [-90, 760],
  });
  const shimmerColor = withAlpha(theme.text, theme.mode === 'dark' ? 0.1 : 0.22);
  return (
    <View style={style} accessibilityLabel="Loading content">
      {Array.from({ length: rows }, (_, i) => (
        <Animated.View
          key={i}
          style={[
            styles.skeletonRow,
            { opacity, width: i % 2 === 0 ? '100%' : '82%' },
          ]}
        >
          {!reduced && (
            <Animated.View
              pointerEvents="none"
              style={[
                styles.skeletonShimmer,
                { backgroundColor: shimmerColor, transform: [{ translateX: shimmerX }] },
              ]}
            />
          )}
        </Animated.View>
      ))}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Reveal
// ---------------------------------------------------------------------------

interface RevealProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  /** Delay before the entrance starts, in ms (used to stagger cards). */
  delay?: number;
  /** Vertical offset at the start; positive values slide up into place. */
  fromY?: number;
  /** Horizontal offset at the start; positive values slide in from the right. */
  fromX?: number;
  duration?: number;
}

/** Short fade-and-slide entrance for content that expands into view. */
export function Reveal({
  children,
  style,
  delay = 0,
  fromY = -4,
  fromX = 0,
  duration = 160,
}: RevealProps) {
  const reducedMotion = useReducedMotion();
  const [opacity] = useState(() => new Animated.Value(0));
  const [translateY] = useState(() => new Animated.Value(fromY));
  const [translateX] = useState(() => new Animated.Value(fromX));
  useEffect(() => {
    if (reducedMotion) {
      opacity.setValue(1);
      translateY.setValue(0);
      translateX.setValue(0);
      return;
    }
    const anim = Animated.parallel([
      Animated.timing(opacity, { toValue: 1, duration, delay, useNativeDriver: true }),
      Animated.timing(translateY, { toValue: 0, duration, delay, useNativeDriver: true }),
      Animated.timing(translateX, { toValue: 0, duration, delay, useNativeDriver: true }),
    ]);
    anim.start();
    return () => anim.stop();
  }, [opacity, translateY, translateX, delay, duration, reducedMotion]);
  return (
    <Animated.View
      style={[{ opacity, transform: [{ translateY }, { translateX }] }, style]}
    >
      {children}
    </Animated.View>
  );
}

// ---------------------------------------------------------------------------
// Collapsible
// ---------------------------------------------------------------------------

interface CollapsibleProps {
  open: boolean;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
  duration?: number;
  /** Also animate width to zero when closed (for inline rows in a horizontal scroll). */
  collapseWidth?: boolean;
}

/** Smoothly animates height and opacity when a section opens or closes. */
export function Collapsible({
  open,
  children,
  style,
  contentStyle,
  duration = 200,
  collapseWidth = false,
}: CollapsibleProps) {
  const reduced = useReducedMotion();
  const [measured, setMeasured] = useState(0);
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const [height] = useState(() => new Animated.Value(0));
  const [width] = useState(() => new Animated.Value(0));
  const [opacity] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (measured <= 0) return;
    if (reduced) {
      height.setValue(open ? measured : 0);
      opacity.setValue(open ? 1 : 0);
      return;
    }
    const anim = Animated.parallel([
      Animated.timing(height, {
        toValue: open ? measured : 0,
        duration,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: false,
      }),
      // Height uses the JS driver, so opacity must use it too: one view cannot
      // mix JS-driven and native-driven animations (native throws).
      Animated.timing(opacity, {
        toValue: open ? 1 : 0,
        duration: open ? duration : Math.min(140, duration),
        useNativeDriver: false,
      }),
    ]);
    anim.start();
    return () => anim.stop();
  }, [open, measured, reduced, duration, height, opacity]);
  useEffect(() => {
    if (!collapseWidth || measuredWidth <= 0) return;
    if (reduced) {
      width.setValue(open ? measuredWidth : 0);
      return;
    }
    const anim = Animated.timing(width, {
      toValue: open ? measuredWidth : 0,
      duration,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    });
    anim.start();
    return () => anim.stop();
  }, [collapseWidth, open, measuredWidth, reduced, duration, width]);
  return (
    <Animated.View
      pointerEvents={open ? 'auto' : 'none'}
      accessibilityElementsHidden={!open}
      importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}
      style={[
        style,
        {
          height: measured > 0 ? height : open ? undefined : 0,
          opacity,
          overflow: 'hidden',
        },
        collapseWidth && {
          width: measuredWidth > 0 ? width : open ? undefined : 0,
        },
      ]}
    >
      <View
        style={contentStyle}
        onLayout={(event) => {
          const { height: nextHeight, width: nextWidth } = event.nativeEvent.layout;
          if (Math.abs(nextHeight - measured) > 0.5) setMeasured(nextHeight);
          if (collapseWidth && Math.abs(nextWidth - measuredWidth) > 0.5) {
            setMeasuredWidth(nextWidth);
          }
        }}
      >
        {children}
      </View>
    </Animated.View>
  );
}

// ---------------------------------------------------------------------------
// ScreenSwap
// ---------------------------------------------------------------------------

interface ScreenSwapProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  /** -1 slides from the left, 1 from the right, 0 fades in place. */
  direction?: -1 | 0 | 1;
}

/** Short fade-and-slide used when switching tabs or sub-tabs. */
export function ScreenSwap({ children, style, direction = 0 }: ScreenSwapProps) {
  const reduced = useReducedMotion();
  const [opacity] = useState(() => new Animated.Value(0));
  const [translateX] = useState(() => new Animated.Value(reduced ? 0 : direction * 14));
  useEffect(() => {
    if (reduced) {
      opacity.setValue(1);
      translateX.setValue(0);
      return;
    }
    const anim = Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: 180,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(translateX, {
        toValue: 0,
        duration: 200,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]);
    anim.start();
    return () => anim.stop();
  }, [opacity, translateX, reduced]);
  return (
    <Animated.View style={[style, { opacity, transform: [{ translateX }] }]}>
      {children}
    </Animated.View>
  );
}

// ---------------------------------------------------------------------------
// FlipReveal
// ---------------------------------------------------------------------------

interface FlipRevealProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  delay?: number;
}

/** Card flip-in for lottery and draft pick reveals. */
export function FlipReveal({ children, style, delay = 0 }: FlipRevealProps) {
  const reduced = useReducedMotion();
  const [progress] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (reduced) {
      progress.setValue(1);
      return;
    }
    const anim = Animated.timing(progress, {
      toValue: 1,
      duration: 300,
      delay,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    anim.start();
    return () => anim.stop();
  }, [progress, delay, reduced]);
  const opacity = progress.interpolate({
    inputRange: [0, 0.4, 1],
    outputRange: [0, 1, 1],
  });
  const rotateY = progress.interpolate({
    inputRange: [0, 1],
    outputRange: ['-86deg', '0deg'],
  });
  const scale = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [0.94, 1],
  });
  return (
    <Animated.View
      style={[
        style,
        {
          opacity,
          backfaceVisibility: 'hidden',
          transform: [{ perspective: 800 }, { rotateY }, { scale }],
        },
      ]}
    >
      {children}
    </Animated.View>
  );
}

// ---------------------------------------------------------------------------
// PulseView
// ---------------------------------------------------------------------------

interface PulseViewProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  active?: boolean;
  minScale?: number;
  maxScale?: number;
  duration?: number;
}

/** Gentle looping scale pulse for badges and live indicators. */
export function PulseView({
  children,
  style,
  active = true,
  minScale = 1,
  maxScale = 1.06,
  duration = 1100,
}: PulseViewProps) {
  const reduced = useReducedMotion();
  const [scale] = useState(() => new Animated.Value(1));
  useEffect(() => {
    if (!active || reduced) {
      scale.setValue(1);
      return;
    }
    scale.setValue(minScale);
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(scale, {
          toValue: maxScale,
          duration: duration / 2,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(scale, {
          toValue: minScale,
          duration: duration / 2,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [active, reduced, minScale, maxScale, duration, scale]);
  return <Animated.View style={[style, { transform: [{ scale }] }]}>{children}</Animated.View>;
}

// ---------------------------------------------------------------------------
// Gradients / SoftGlow
// ---------------------------------------------------------------------------

interface GradientOverlayProps {
  colors: string[];
  start?: { x: number; y: number };
  end?: { x: number; y: number };
  style?: StyleProp<ViewStyle>;
}

/** Absolute-fill SVG color blend for hero cards. Needs a non-zero parent size. */
export function GradientOverlay({
  colors,
  start = { x: 0, y: 0 },
  end = { x: 1, y: 1 },
  style,
}: GradientOverlayProps) {
  const rawId = useId();
  const id = `grad-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, style]}>
      <Svg width="100%" height="100%" preserveAspectRatio="none">
        <Defs>
          <LinearGradient id={id} x1={start.x} y1={start.y} x2={end.x} y2={end.y}>
            {colors.map((color, index) => (
              <Stop
                key={index}
                offset={`${Math.round((index / Math.max(1, colors.length - 1)) * 100)}%`}
                stopColor={color}
                stopOpacity={1}
              />
            ))}
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${id})`} />
      </Svg>
    </View>
  );
}

interface SoftGlowProps {
  color: string;
  size?: number;
  opacity?: number;
  style?: StyleProp<ViewStyle>;
}

/** Soft radial halo placed behind logos and badges. */
export function SoftGlow({ color, size = 120, opacity = 0.45, style }: SoftGlowProps) {
  const rawId = useId();
  const id = `glow-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  return (
    <View
      pointerEvents="none"
      style={[{ position: 'absolute', width: size, height: size }, style]}
    >
      <Svg width={size} height={size}>
        <Defs>
          <RadialGradient id={id} cx="50%" cy="50%" r="50%">
            <Stop offset="0%" stopColor={color} stopOpacity={opacity} />
            <Stop offset="100%" stopColor={color} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Circle cx={size / 2} cy={size / 2} r={size / 2} fill={`url(#${id})`} />
      </Svg>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    card: {
      backgroundColor: t.card,
      borderRadius: RADIUS.lg,
      borderWidth: 1,
      borderColor: t.border,
      borderTopColor: t.mode === 'dark' ? withAlpha(t.text, 0.14) : t.border,
      padding: SPACE.lg,
      shadowColor: t.cardShadow.color,
      shadowOpacity: t.cardShadow.opacity,
      shadowRadius: t.cardShadow.radius,
      shadowOffset: { width: 0, height: t.cardShadow.offsetY },
      elevation: t.cardShadow.elevation,
    },
    cardCompact: { padding: SPACE.md },
    cardFlush: { padding: 0 },
    sectionLabelRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: SPACE.sm,
    },
    sectionLabelBar: {
      width: 3,
      height: 12,
      borderRadius: 2,
      backgroundColor: t.accent,
    },
    sectionLabel: {
      color: t.textMuted,
      fontSize: 11,
      fontWeight: '800',
      letterSpacing: 0.8,
      flexShrink: 1,
    },
    emptyState: {
      alignItems: 'center',
      paddingVertical: SPACE.xxl,
      paddingHorizontal: SPACE.xl,
      gap: SPACE.md,
    },
    emptyMark: {
      width: 56,
      height: 56,
      borderRadius: 28,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: withAlpha(t.goldLight, 0.1),
      borderWidth: 1,
      borderColor: withAlpha(t.goldLight, 0.35),
    },
    emptyTitle: {
      color: t.textMuted,
      fontSize: 13,
      lineHeight: 18,
      textAlign: 'center',
    },
    emptyHint: {
      color: t.textDim,
      fontSize: 12,
      lineHeight: 16,
      textAlign: 'center',
    },
    chip: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: SPACE.xs,
      minHeight: 36,
      paddingVertical: SPACE.md,
      paddingHorizontal: SPACE.lg,
      borderRadius: RADIUS.pill,
      backgroundColor: t.inset,
      borderWidth: 1,
      borderColor: t.border,
    },
    chipCompact: {
      minHeight: 30,
      paddingVertical: SPACE.xs,
      paddingHorizontal: SPACE.md,
    },
    chipActive: {
      backgroundColor: t.accentSoft,
      borderColor: t.accentBorder,
    },
    chipText: {
      color: t.textBody,
      fontSize: 12,
      fontWeight: '700',
    },
    chipTextActive: { color: t.accentText },
    chipBadge: {
      backgroundColor: t.danger,
      borderRadius: RADIUS.pill,
      minWidth: 16,
      height: 16,
      paddingHorizontal: 4,
      alignItems: 'center',
      justifyContent: 'center',
    },
    chipBadgeText: { color: '#FFFFFF', fontSize: 10, fontWeight: '800' },
    button: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: SPACE.sm,
      minHeight: 44,
      paddingVertical: SPACE.lg,
      paddingHorizontal: SPACE.xl,
      borderRadius: RADIUS.md,
      borderWidth: 1,
    },
    buttonCompact: {
      minHeight: 38,
      paddingVertical: SPACE.md,
      paddingHorizontal: SPACE.lg,
    },
    buttonOutline: { borderWidth: 1 },
    buttonText: {
      fontSize: 14,
      fontWeight: '800',
    },
    disabled: { opacity: 0.45 },
    pressed: { opacity: 0.82 },
    iconBtn: {
      alignItems: 'center',
      justifyContent: 'center',
      minWidth: 44,
      minHeight: 44,
      borderRadius: RADIUS.md,
      backgroundColor: t.inset,
      borderWidth: 1,
      borderColor: t.border,
    },
    iconBtnCompact: { minWidth: 38, minHeight: 38 },
    kavWrap: { flex: 1 },
    modalOverlay: {
      flex: 1,
      justifyContent: 'center',
      padding: SPACE.xl,
    },
    modalOverlaySheet: {
      justifyContent: 'flex-end',
      padding: 0,
    },
    modalCard: {
      width: '100%',
      backgroundColor: t.card,
      borderRadius: RADIUS.xl,
      borderWidth: 1,
      borderColor: t.border,
      borderTopColor: t.mode === 'dark' ? withAlpha(t.text, 0.14) : t.border,
      padding: SPACE.xl,
      shadowColor: t.cardShadow.color,
      shadowOpacity: t.cardShadow.opacity,
      shadowRadius: t.cardShadow.radius,
      shadowOffset: { width: 0, height: t.cardShadow.offsetY },
      elevation: t.cardShadow.elevation,
    },
    modalCardSheet: {
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      borderBottomLeftRadius: 0,
      borderBottomRightRadius: 0,
      borderBottomWidth: 0,
      paddingBottom: 24,
    },
    sheetDragArea: {
      alignSelf: 'stretch',
      alignItems: 'center',
      paddingTop: 8,
      paddingBottom: 6,
      marginTop: -8,
    },
    sheetHandle: {
      alignSelf: 'center',
      width: 40,
      height: 4,
      borderRadius: 2,
      backgroundColor: t.border,
    },
    skeletonRow: {
      height: 30,
      borderRadius: RADIUS.sm,
      backgroundColor: t.inset,
      borderWidth: 1,
      borderColor: t.borderSoft,
      marginBottom: SPACE.md,
      overflow: 'hidden',
      position: 'relative',
    },
    skeletonShimmer: {
      position: 'absolute',
      top: 0,
      bottom: 0,
      left: 0,
      width: 90,
      borderRadius: RADIUS.sm,
    },
    modalHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: SPACE.md,
      marginBottom: SPACE.lg,
    },
    modalTitleWrap: { flex: 1 },
    modalTitle: {
      color: t.text,
      fontSize: 16,
      fontWeight: '800',
    },
    modalClose: {
      paddingHorizontal: SPACE.md,
      paddingVertical: SPACE.md,
      marginVertical: -SPACE.md,
    },
    modalCloseText: {
      color: t.accentText,
      fontSize: 14,
      fontWeight: '700',
    },
  });
