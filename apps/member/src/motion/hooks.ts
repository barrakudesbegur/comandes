import { useEffect, useRef } from 'react';
import {
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
  ReduceMotion,
} from 'react-native-reanimated';

import { PRESS_SCALE, springs } from './springs.ts';

/**
 * The press-scale spring every tappable surface uses (Button, Card, Chip, the tab bar's "+"):
 *
 *     const press = usePressScale();
 *     <Pressable onPressIn={press.onPressIn} onPressOut={press.onPressOut}>
 *       <Animated.View style={press.style}>…</Animated.View>
 *     </Pressable>
 */
export function usePressScale(scaleTo: number = PRESS_SCALE) {
  const scale = useSharedValue(1);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: scale.get() }] }));
  return {
    style,
    scale,
    onPressIn: () => {
      scale.set(withSpring(scaleTo, springs.press));
    },
    onPressOut: () => {
      scale.set(withSpring(1, springs.press));
    },
  };
}

/**
 * A bump when a value goes up: the cart bar when a product is added, a tab's badge when a new order arrives.
 *
 *     const bump = useBump(cartCount);
 *     <Animated.View style={bump}>…</Animated.View>
 */
export function useBump(value: number, amount = 0.14) {
  const scale = useSharedValue(1);
  const previousRef = useRef(value);
  useEffect(() => {
    if (value > previousRef.current) {
      scale.set(withSequence(withSpring(1 + amount, springs.press), withSpring(1, springs.bouncy)));
    }
    previousRef.current = value;
  }, [value, amount, scale]);
  return useAnimatedStyle(() => ({ transform: [{ scale: scale.get() }] }));
}

/**
 * A short highlight when something changed under you, such as a cart line taking a new price or price label (ADR
 * 0013): the overlay's opacity goes up and back in under 300 ms whenever `key` changes (not on the first render). With
 * reduced motion on it jumps to the end, so nothing flashes.
 *
 *     const flash = useFlash(`${price}|${label}`);
 *     <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: colors.primarySoft }, flash]} />
 */
export function useFlash(key: string) {
  const opacity = useSharedValue(0);
  const previousRef = useRef(key);
  useEffect(() => {
    if (key === previousRef.current) return;
    previousRef.current = key;
    opacity.set(
      withSequence(
        withTiming(1, { duration: 120, reduceMotion: ReduceMotion.System }),
        withTiming(0, { duration: 180, reduceMotion: ReduceMotion.System }),
      ),
    );
  }, [key, opacity]);
  return useAnimatedStyle(() => ({ opacity: opacity.get() }));
}

/**
 * A pop when something gets picked for you: the options a suggestion picks at once. Each new non-zero `token` pops
 * it once; 0 rests.
 *
 *     const pop = usePop(token);
 *     <Animated.View style={pop}>…</Animated.View>
 */
export function usePop(token: number, amount = 0.1) {
  const scale = useSharedValue(1);
  useEffect(() => {
    if (token === 0) return;
    scale.set(withSequence(withSpring(1 + amount, springs.press), withSpring(1, springs.bouncy)));
  }, [token, amount, scale]);
  return useAnimatedStyle(() => ({ transform: [{ scale: scale.get() }] }));
}

/** A shake for a wrong PIN or a refused value. Call `shake()`; spread `style` on the view. */
export function useShake() {
  const offset = useSharedValue(0);
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: offset.get() }] }));
  const step = { duration: 45, reduceMotion: ReduceMotion.System };
  return {
    style,
    shake: () => {
      offset.set(
        withSequence(
          withTiming(-10, step),
          withTiming(10, step),
          withTiming(-7, step),
          withTiming(7, step),
          withTiming(0, step),
        ),
      );
    },
  };
}
