/* eslint-env jest */
// Inert mocks for native animation modules that do not run in Jest.

jest.mock('@shopify/react-native-skia', () => {
  const React = require('react');
  const { View } = require('react-native');
  const makeHost = (name) =>
    function SkiaHost({ children, ...props }) {
      return React.createElement(View, { ...props, testID: props.testID ?? name }, children);
    };
  return {
    __esModule: true,
    Canvas: makeHost('Canvas'),
    Group: makeHost('Group'),
    Rect: makeHost('Rect'),
    Circle: makeHost('Circle'),
    Path: makeHost('Path'),
    LinearGradient: makeHost('LinearGradient'),
    RadialGradient: makeHost('RadialGradient'),
    DashPathEffect: makeHost('DashPathEffect'),
    vec: (x, y) => ({ x, y }),
  };
});

jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  useSharedValue: (initial) => ({ value: initial }),
  useDerivedValue: (fn) => ({ value: fn() }),
  withTiming: (value) => value,
  withRepeat: (value) => value,
  cancelAnimation: () => {},
  Easing: {
    linear: () => 0,
  },
}));
