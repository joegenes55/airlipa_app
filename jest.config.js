/**
 * Jest configuration.
 *
 * `lucide-react-native` resolves, through the "react-native" condition of its exports map, to an
 * ES-module build. Metro handles that fine, but Jest only transforms `react-native` itself
 * (transformIgnorePatterns in @react-native/jest-preset), so importing it in a test fails on the
 * `export` keyword. The package ships an equivalent CommonJS build, which is what Node would pick,
 * so tests are pointed at that instead of widening the transform to a whole dependency tree.
 *
 * Metro keeps resolving the ESM build - this mapping only exists for the test runner.
 */
module.exports = {
  preset: '@react-native/jest-preset',
  moduleNameMapper: {
    '^lucide-react-native$': '<rootDir>/node_modules/lucide-react-native/dist/cjs/lucide-react-native.js',
    '^lucide-react-native/icons/(.*)$':
      '<rootDir>/node_modules/lucide-react-native/dist/cjs/icons/$1.js',
  },
};
