import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';

export default [
  { ignores: ['extensions/migrator/bundle.js', 'extensions/importer/bundle.js'] },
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
      curly: 'error',
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', ignoreRestSiblings: true }],
      'react-hooks/exhaustive-deps': 'error',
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
