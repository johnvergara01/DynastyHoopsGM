import React, { useRef, useState } from 'react';
import {
  GestureResponderEvent,
  LayoutChangeEvent,
  StyleSheet,
  View,
} from 'react-native';
import { Text } from './AppText';
import { useTheme } from '../theme';

const THUMB = 26;
const TOUCH_HEIGHT = 40;
/** Finger travel (px) before a gesture is locked to horizontal or vertical. */
const AXIS_LOCK = 4;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

interface StatSliderProps {
  min: number;
  max: number;
  step?: number;
  value: number;
  onChange: (value: number) => void;
  /** Text shown for the current value, e.g. "80+" or "Any". */
  label: string;
  /** Text shown while dragging; defaults to "<value>+". */
  formatValue?: (value: number) => string;
  accessibilityLabel?: string;
  /**
   * Called with true when a finger touches the slider and false when it lifts.
   * Use it to set `scrollEnabled={false}` on the parent ScrollView, so the list
   * cannot scroll while the slider is in use.
   */
  onSlidingChange?: (sliding: boolean) => void;
}

interface RangeSliderProps {
  min: number;
  max: number;
  step?: number;
  low: number;
  high: number;
  onChange: (low: number, high: number) => void;
  /** Text shown for the current range, e.g. "60 – 85" or "Any". */
  label: string;
  /** Text for one end while dragging; defaults to the plain number. */
  formatValue?: (value: number) => string;
  accessibilityLabel?: string;
  /** See StatSliderProps.onSlidingChange. */
  onSlidingChange?: (sliding: boolean) => void;
}

interface GestureStart {
  /** Page coordinates where the finger touched down. */
  x: number;
  y: number;
  /** Touch X relative to the slider at touch down (used for taps). */
  locationX: number;
  /** 'none' until the finger moves; then 'x' (drag thumb) or 'y' (scroll). */
  axis: 'none' | 'x' | 'y';
}

function snap(raw: number, min: number, max: number, step: number): number {
  const snapped = min + Math.round((raw - min) / step) * step;
  return clamp(Number(snapped.toFixed(4)), min, max);
}

function useTrackWidth() {
  const [width, setWidth] = useState(0);
  const onLayout = (e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width);
  return { width, onLayout };
}

function startGesture(e: GestureResponderEvent): GestureStart {
  const { pageX, pageY, locationX } = e.nativeEvent;
  return { x: pageX, y: pageY, locationX, axis: 'none' };
}

/**
 * Locks a gesture to horizontal (slider drag) or vertical (parent scroll) once
 * the finger has moved a few pixels. Returns false while still undecided.
 * `true` = horizontal drag, `false` = vertical scroll.
 */
function axisIsHorizontal(start: GestureStart, e: GestureResponderEvent): boolean | null {
  if (start.axis !== 'none') return start.axis === 'x';
  const dx = e.nativeEvent.pageX - start.x;
  const dy = e.nativeEvent.pageY - start.y;
  const adx = Math.abs(dx);
  const ady = Math.abs(dy);
  if (adx > AXIS_LOCK && adx >= ady) {
    start.axis = 'x';
    return true;
  }
  if (ady > AXIS_LOCK && ady > adx) {
    start.axis = 'y';
    return false;
  }
  return null;
}

/**
 * Single-thumb slider for a numeric filter (e.g. minimum rating).
 *
 *  - Dragging updates only this component (local preview); the parent's
 *    onChange fires once on release, so the heavy filter screen does not
 *    re-render on every touch move.
 *  - The gesture is locked to horizontal or vertical after a few pixels. Only
 *    a horizontal drag changes the value; a vertical drag does nothing (the
 *    parent receives `onSlidingChange(true/false)` so it can turn off
 *    scrolling for the whole touch). A short tap on the track jumps the
 *    thumb to that spot.
 *  - Uses responder props on a plain View, so it needs no native module.
 */
export function StatSlider({
  min,
  max,
  step = 1,
  value,
  onChange,
  label,
  formatValue,
  accessibilityLabel,
  onSlidingChange,
}: StatSliderProps) {
  const { theme } = useTheme();
  const { width, onLayout } = useTrackWidth();
  const [preview, setPreview] = useState<number | null>(null);
  const previewRef = useRef<number | null>(null);
  const startRef = useRef<GestureStart | null>(null);
  const usable = Math.max(1, width - THUMB);
  const shown = clamp(preview ?? value, min, max);
  const pos = ((shown - min) / (max - min)) * usable;
  const labelFor = (v: number) => (formatValue ? formatValue(v) : `${v}+`);

  const valueFromX = (x: number): number => {
    const ratio = clamp((x - THUMB / 2) / usable, 0, 1);
    return snap(min + ratio * (max - min), min, max, step);
  };

  const previewFromX = (x: number) => {
    const next = valueFromX(x);
    previewRef.current = next;
    setPreview(next);
  };

  const resetPreview = () => {
    previewRef.current = null;
    setPreview(null);
  };

  const commit = (next: number | null) => {
    resetPreview();
    if (next !== null && next !== clamp(value, min, max)) onChange(next);
  };

  const handleGrant = (e: GestureResponderEvent) => {
    startRef.current = startGesture(e);
    resetPreview();
    onSlidingChange?.(true);
  };

  const handleMove = (e: GestureResponderEvent) => {
    const start = startRef.current;
    if (!start) return;
    if (axisIsHorizontal(start, e) === true) previewFromX(e.nativeEvent.locationX);
  };

  const handleRelease = () => {
    const start = startRef.current;
    startRef.current = null;
    onSlidingChange?.(false);
    if (!start || start.axis === 'y') {
      resetPreview();
      return;
    }
    // Tap without a drag: jump to the tapped spot.
    commit(start.axis === 'none' ? valueFromX(start.locationX) : previewRef.current);
  };

  const handleTerminate = () => {
    const start = startRef.current;
    startRef.current = null;
    onSlidingChange?.(false);
    commit(start?.axis === 'x' ? previewRef.current : null);
  };

  return (
    <View>
      <Text style={[styles.value, { color: theme.accentText }]}>
        {preview !== null ? labelFor(preview) : label}
      </Text>
      <View
        style={styles.touchArea}
        onLayout={onLayout}
        pointerEvents="box-only"
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={accessibilityLabel}
        accessibilityValue={{ text: label }}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderTerminationRequest={() => false}
        onResponderGrant={handleGrant}
        onResponderMove={handleMove}
        onResponderRelease={handleRelease}
        onResponderTerminate={handleTerminate}
      >
        <View
          pointerEvents="none"
          style={[
            styles.track,
            { backgroundColor: theme.inset, borderColor: theme.border, width: usable },
          ]}
        >
          <View style={[styles.fill, { backgroundColor: theme.accentText, width: pos }]} />
        </View>
        <View
          pointerEvents="none"
          style={[styles.thumb, { backgroundColor: theme.accentText, left: pos }]}
        />
      </View>
    </View>
  );
}

interface RangePreview {
  low: number;
  high: number;
}

/**
 * Two-thumb slider for a numeric range (e.g. overall rating 60–85).
 * The thumbs cannot cross; tapping the track moves the nearer thumb.
 * Uses the same local preview, axis lock and `onSlidingChange` as StatSlider,
 * so dragging a thumb never moves the surrounding scroll view.
 */
export function RangeSlider({
  min,
  max,
  step = 1,
  low,
  high,
  onChange,
  label,
  formatValue,
  accessibilityLabel,
  onSlidingChange,
}: RangeSliderProps) {
  const { theme } = useTheme();
  const { width, onLayout } = useTrackWidth();
  const [preview, setPreview] = useState<RangePreview | null>(null);
  const previewRef = useRef<RangePreview | null>(null);
  const startRef = useRef<GestureStart | null>(null);
  const active = useRef<'low' | 'high'>('low');
  const usable = Math.max(1, width - THUMB);

  const propLow = clamp(Math.min(low, high), min, max);
  const propHigh = clamp(Math.max(low, high), min, max);
  const a = preview ? clamp(Math.min(preview.low, preview.high), min, max) : propLow;
  const b = preview ? clamp(Math.max(preview.low, preview.high), min, max) : propHigh;
  const lowPos = ((a - min) / (max - min)) * usable;
  const highPos = ((b - min) / (max - min)) * usable;

  const valueFromX = (x: number): number => {
    const ratio = clamp((x - THUMB / 2) / usable, 0, 1);
    return snap(min + ratio * (max - min), min, max, step);
  };

  const previewAtX = (x: number) => {
    const v = valueFromX(x);
    const next: RangePreview =
      active.current === 'low'
        ? { low: Math.min(v, b), high: b }
        : { low: a, high: Math.max(v, a) };
    previewRef.current = next;
    setPreview(next);
  };

  const resetPreview = () => {
    previewRef.current = null;
    setPreview(null);
  };

  const commit = (next: RangePreview | null) => {
    resetPreview();
    if (next && (next.low !== propLow || next.high !== propHigh)) {
      onChange(next.low, next.high);
    }
  };

  const pickThumb = (x: number) => {
    const ratio = clamp((x - THUMB / 2) / usable, 0, 1);
    const raw = min + ratio * (max - min);
    const dLow = Math.abs(raw - a);
    const dHigh = Math.abs(raw - b);
    if (dLow < dHigh) active.current = 'low';
    else if (dHigh < dLow) active.current = 'high';
    else active.current = raw <= a ? 'low' : 'high';
  };

  const handleGrant = (e: GestureResponderEvent) => {
    const start = startGesture(e);
    startRef.current = start;
    pickThumb(start.locationX);
    resetPreview();
    onSlidingChange?.(true);
  };

  const handleMove = (e: GestureResponderEvent) => {
    const start = startRef.current;
    if (!start) return;
    if (axisIsHorizontal(start, e) === true) previewAtX(e.nativeEvent.locationX);
  };

  const handleRelease = () => {
    const start = startRef.current;
    startRef.current = null;
    onSlidingChange?.(false);
    if (!start || start.axis === 'y') {
      resetPreview();
      return;
    }
    if (start.axis === 'none') {
      // Tap without a drag: move the nearer thumb to the tapped spot.
      const v = valueFromX(start.locationX);
      commit(
        active.current === 'low'
          ? { low: Math.min(v, propHigh), high: propHigh }
          : { low: propLow, high: Math.max(v, propLow) }
      );
      return;
    }
    commit(previewRef.current);
  };

  const handleTerminate = () => {
    const start = startRef.current;
    startRef.current = null;
    onSlidingChange?.(false);
    commit(start?.axis === 'x' ? previewRef.current : null);
  };

  const fmt = (v: number) => (formatValue ? formatValue(v) : `${v}`);
  const showLabel = preview
    ? `${a <= min ? 'Any' : fmt(a)} – ${b >= max ? 'Any' : fmt(b)}`
    : label;

  return (
    <View>
      <Text style={[styles.value, { color: theme.accentText }]}>{showLabel}</Text>
      <View
        style={styles.touchArea}
        onLayout={onLayout}
        pointerEvents="box-only"
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={accessibilityLabel}
        accessibilityValue={{ text: label }}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderTerminationRequest={() => false}
        onResponderGrant={handleGrant}
        onResponderMove={handleMove}
        onResponderRelease={handleRelease}
        onResponderTerminate={handleTerminate}
      >
        <View
          pointerEvents="none"
          style={[
            styles.track,
            { backgroundColor: theme.inset, borderColor: theme.border, width: usable },
          ]}
        >
          <View
            style={[
              styles.fill,
              {
                backgroundColor: theme.accentText,
                left: lowPos,
                width: Math.max(0, highPos - lowPos),
              },
            ]}
          />
        </View>
        <View
          pointerEvents="none"
          style={[
            styles.thumb,
            styles.thumbLow,
            { backgroundColor: theme.accentText, left: lowPos },
          ]}
        />
        <View
          pointerEvents="none"
          style={[styles.thumb, { backgroundColor: theme.accentText, left: highPos }]}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  value: {
    fontSize: 13,
    fontWeight: '800',
    textAlign: 'right',
    marginTop: 2,
    marginBottom: 2,
  },
  touchArea: {
    height: TOUCH_HEIGHT,
    justifyContent: 'center',
  },
  track: {
    position: 'absolute',
    left: THUMB / 2,
    top: (TOUCH_HEIGHT - 6) / 2,
    height: 6,
    borderRadius: 3,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  fill: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    borderRadius: 3,
  },
  thumb: {
    position: 'absolute',
    top: (TOUCH_HEIGHT - THUMB) / 2,
    width: THUMB,
    height: THUMB,
    borderRadius: THUMB / 2,
  },
  thumbLow: {
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.55)',
  },
});
