import { useEffect, useRef } from 'react';
import { Animated, Easing } from 'react-native';

import { LoaderGlyph } from './icons';

/** A loader that spins with the native driver for as long as it is shown. */
export function SpinningLoader({ color, size = 16 }: { color: string; size?: number }) {
  const turn = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(turn, {
        toValue: 1,
        duration: 900,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [turn]);
  const rotate = turn.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });
  return (
    <Animated.View style={{ transform: [{ rotate }] }}>
      <LoaderGlyph size={size} color={color} />
    </Animated.View>
  );
}
