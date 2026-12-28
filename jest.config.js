/**
 * Jest config for React Native screen component tests (Expo SDK 58 preset).
 * Node engine/storage tests keep using `npm test` (tsx --test tests/*.test.ts);
 * this config only picks up tests under tests/ui.
 */
module.exports = {
  preset: 'jest-expo',
  testMatch: ['<rootDir>/tests/ui/**/*.test.tsx'],
  setupFiles: ['<rootDir>/jest.setup.js'],
  transformIgnorePatterns: [
    'node_modules/(?!((jest-)?react-native|@react-native(-community)?)|expo(nent)?|@expo(nent)?/.*|@expo-google-fonts/.*|react-navigation|@react-navigation/.*|@sentry/react-native|native-base|react-native-svg|@shopify/react-native-skia)',
  ],
};
