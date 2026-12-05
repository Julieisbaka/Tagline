// ESLint 10 tracks JSX references natively, so react/jsx-uses-vars is obsolete.
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';

export default [
  {
    files: ['**/*.{js,jsx,cjs,mjs}'],
    languageOptions: {
      parserOptions: {
        ecmaVersion: 'latest',
        sourceType: 'module',
        ecmaFeatures: { jsx: true },
      },
      globals: { ...globals.browser, ...globals.node },
    },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      // I personally prefer warn over error since to me error is for stuff that doesn't work where as linting rules show stuff that does work but should be done diffrentely.
      curly: 'warn',
      eqeqeq: ['warn', 'always', { null: 'ignore' }],
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_', ignoreRestSiblings: true }],
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
  {
    // CommonJS files (tests, scripts, electron main/preload).
    files: ['tests/**/*.cjs', 'scripts/**/*.cjs', 'electron/**/*.cjs'],
    languageOptions: {
      sourceType: 'commonjs',
    },
  },
];
