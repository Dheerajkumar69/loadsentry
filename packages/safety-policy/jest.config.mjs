export default {
  preset: 'ts-jest/presets/default-esm',
  testEnvironment: 'node',
  extensionsToTreatAsEsm: ['.ts'],
  moduleNameMapper: {
    '^(\\.\\.\\/.*)\\.js$': '$1',
    '^\\.\\/(.*)\\.js$': './$1',
  },
  transform: {
    '^.+\\.ts$': ['ts-jest', {
      useESM: true,
      tsconfig: './tsconfig.json',
    }],
  },
  testMatch: ['**/src/**/*.test.ts'],
};
