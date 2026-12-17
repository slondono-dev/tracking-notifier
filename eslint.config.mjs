import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist', 'node_modules', 'webhook-mock'] },
  ...tseslint.configs.recommended,
  {
    // Rule one: the domain imports nothing but itself
    files: ['src/domain/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [{ regex: '^(?!\\./)', message: 'domain can only import from domain' }],
      }],
    },
  },
  {
    // Rule two: the application layer never imports infrastructure or libraries.
    files: ['src/application/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [{ regex: '^(?!\\.)|infrastructure', message: 'application can only import from domain and application' }],
      }],
    },
  },
);