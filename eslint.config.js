import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';

export default [
  { ignores: ['extensions/migrator/bundle.js', 'extensions/imported/bundle.js'] },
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
