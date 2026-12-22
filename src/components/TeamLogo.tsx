import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { TeamLogoConfig } from '../engine/types';

interface TeamLogoProps {
  logo: TeamLogoConfig;
  size?: number;
}

export function TeamLogo({ logo, size = 40 }: TeamLogoProps) {
  const isCircle = logo.shape === 'circle';
  const isDiamond = logo.shape === 'diamond';

  const containerStyle = {
    width: size,
    height: size,
    backgroundColor: logo.primaryColor,
    borderColor: logo.secondaryColor,
    borderWidth: Math.max(2, Math.round(size * 0.07)),
    borderRadius: isCircle
      ? size / 2
      : isDiamond
        ? Math.round(size * 0.16)
        : Math.round(size * 0.22),
    borderBottomLeftRadius:
      logo.shape === 'shield' ? Math.round(size * 0.45) : undefined,
    borderBottomRightRadius:
      logo.shape === 'shield' ? Math.round(size * 0.45) : undefined,
    // NOTE: never emit `transform: undefined` — RN's style differ converts
    // explicit undefined to null and processTransform crashes on null.forEach.
    ...(isDiamond ? { transform: [{ rotate: '45deg' }, { scale: 0.82 }] } : {}),
  };

  return (
    <View style={[styles.base, containerStyle]}>
      <Text
        style={[
          styles.monogram,
          {
            fontSize: Math.max(10, Math.round(size * 0.34)),
            ...(isDiamond ? { transform: [{ rotate: '-45deg' }] } : {}),
          },
        ]}
        numberOfLines={1}
      >
        {logo.monogram}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  base: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  monogram: {
    color: '#FFFFFF',
    fontWeight: '900',
    letterSpacing: 0.4,
    textShadowColor: 'rgba(0,0,0,0.45)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 2,
  },
});
