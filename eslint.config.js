import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'
import { MAX_LINES_BASELINE, MAX_LINES_LIMIT } from './eslint.max-lines-baseline.mjs'

const maxLinesBaseOptions = {
  skipBlankLines: true,
  skipComments: true,
}

const maxLinesBaselineConfigs = Object.entries(MAX_LINES_BASELINE).map(([file, max]) => ({
  files: [file],
  rules: {
    'max-lines': ['error', { ...maxLinesBaseOptions, max }],
  },
}))

export default defineConfig([
  globalIgnores([
    'dist',
    'desktop-dist',
    'package-dist',
    'package-offline',
    'android/.android-sdk',
    'android/.gradle',
    'android/.gradle-download',
    'android/**/build',
    'android/app/src/main/assets',
  ]),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      globals: globals.browser,
    },
  },
  {
    files: ['server/**/*.mjs', 'desktop/**/*.mjs'],
    extends: [js.configs.recommended],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: globals.node,
    },
    rules: {
      'no-console': 'warn',
      'no-empty': 'warn',
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }],
      'no-control-regex': 'warn',
      'no-useless-escape': 'warn',
      'no-useless-assignment': 'warn',
      'preserve-caught-error': 'warn',
    },
  },
  {
    files: ['tests/**/*.mjs'],
    extends: [js.configs.recommended],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: {
        ...globals.node,
        describe: 'readonly',
        it: 'readonly',
        test: 'readonly',
        expect: 'readonly',
        vi: 'readonly',
        beforeEach: 'readonly',
        afterEach: 'readonly',
        beforeAll: 'readonly',
        afterAll: 'readonly',
      },
    },
    rules: {
      'no-console': 'warn',
      'no-empty': 'warn',
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }],
      'no-control-regex': 'warn',
      'no-useless-escape': 'warn',
      'no-useless-assignment': 'warn',
      'preserve-caught-error': 'warn',
    },
  },
  {
    files: [
      'src/**/*.{js,mjs,cjs,ts,tsx}',
      'server/**/*.{js,mjs,cjs,ts,tsx}',
      'desktop/**/*.{js,mjs,cjs,ts,tsx}',
      'bin/**/*.{js,mjs,cjs,ts,tsx}',
      'scripts/**/*.{js,mjs,cjs,ts,tsx}',
      'skills/**/*.{js,mjs,cjs,ts,tsx}',
      'plugins/**/*.{js,mjs,cjs,ts,tsx}',
      'tests/**/*.{js,mjs,cjs,ts,tsx}',
    ],
    rules: {
      'max-lines': ['error', { ...maxLinesBaseOptions, max: MAX_LINES_LIMIT }],
    },
  },
  ...maxLinesBaselineConfigs,
])
