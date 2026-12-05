// One flat config for the whole repo (ESLint finds it from any workspace). Type-aware and strict: every rule is an
// error, and `--max-warnings 0` fails on anything else. Prettier owns formatting (eslint-config-prettier is last).
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

import js from '@eslint/js';
import eslintReact from '@eslint-react/eslint-plugin';
import pluginQuery from '@tanstack/eslint-plugin-query';
import vitest from '@vitest/eslint-plugin';
import type { Linter } from 'eslint';
import { defineConfig, globalIgnores } from 'eslint/config';
import prettier from 'eslint-config-prettier';
import { createTypeScriptImportResolver } from 'eslint-import-resolver-typescript';
import { importX } from 'eslint-plugin-import-x';
import reactHooks from 'eslint-plugin-react-hooks';
import svelte from 'eslint-plugin-svelte';
import globals from 'globals';
import tseslint from 'typescript-eslint';

import svelteConfig from './apps/customer/svelte.config.ts';

const workspaces = [
  '.',
  ...['packages', 'apps'].flatMap((group) =>
    readdirSync(join(import.meta.dirname, group), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => `${group}/${entry.name}`),
  ),
];

/** The shared packages run in the Worker, React Native and browsers alike. */
const sharedSources = ['packages/*/src/**/*.ts'];
const memberSources = ['apps/member/**/*.{ts,tsx}'];
const customerSources = ['apps/customer/**/*.{ts,svelte}'];
const tests = ['**/test/**/*.ts', '**/*.test.ts'];
const configFiles = ['**/*.config.{ts,js}', 'scripts/**/*.ts', 'packages/*/scripts/**/*.ts', 'apps/*/scripts/**/*.ts'];
/** Dev-only code: end-to-end tests and in-browser API mocks (never in a production bundle). */
const devOnly = ['**/e2e/**/*.ts', '**/src/mocks/**/*.ts'];

/** Colours come from the theme tokens (CLAUDE.md › UI), never from literals in the apps. */
const noColourLiterals = {
  selector: String.raw`Literal[value=/^(#[0-9a-fA-F]{3,8}|rgba?\(|hsla?\()/]`,
  message: 'Use a theme token (@comandes/theme) instead of a colour literal.',
};

/**
 * Words on screen come from each app's own Catalan, by problem code (docs/plan.md › Decisions log, 1 Dec 2026), never
 * from a problem's `title` or `detail` or an error's `message`: those are English, from the API, Stripe or an SDK.
 * Passing them to a `log…` call is fine. The apps' API layers, which build the errors, don't get this rule.
 */
const errorNames = '/^(error|err|e|failure|thrown|cause|reason|problem)$/';
const noApiProseMessage =
  'English from the API or an SDK never reaches the screen: show the Catalan for its code (errorMessage), and log the rest.';
const noApiProse = [
  {
    selector: `MemberExpression[property.name=/^(detail|title)$/][object.name=${errorNames}]`,
    message: noApiProseMessage,
  },
  {
    selector: "MemberExpression[property.name=/^(detail|title)$/][object.property.name='problem']",
    message: noApiProseMessage,
  },
  {
    selector: `MemberExpression[property.name='message'][object.name=${errorNames}]:not(CallExpression[callee.name=/^log/] *)`,
    message: noApiProseMessage,
  },
];

const memberRestrictions = [
  { selector: 'TSEnumDeclaration', message: 'Use a union of literals.' },
  noColourLiterals,
  // What eslint-plugin-expo checks (it isn't on ESLint 10 yet): Expo inlines only `process.env.EXPO_PUBLIC_X`
  // written out in full, and `boxShadow` replaces the old shadow props.
  {
    selector:
      "MemberExpression[computed=true][property.type!='Literal'][object.type='MemberExpression'][object.object.name='process'][object.property.name='env']",
    message: 'Write process.env.EXPO_PUBLIC_NAME out in full: Expo inlines only static names.',
  },
  {
    selector: "VariableDeclarator[id.type='ObjectPattern'][init.object.name='process'][init.property.name='env']",
    message: 'Write process.env.EXPO_PUBLIC_NAME out in full: Expo inlines only static names.',
  },
  {
    selector: 'Property[key.name=/^(shadowColor|shadowOffset|shadowOpacity|shadowRadius|elevation)$/]',
    message: 'Use boxShadow with a theme shadow (boxShadow(theme.shadows.card)).',
  },
];

const customerRestrictions = [{ selector: 'TSEnumDeclaration', message: 'Use a union of literals.' }, noColourLiterals];

export default defineConfig(
  globalIgnores([
    '**/node_modules/',
    '**/dist/',
    '**/coverage/',
    '**/.expo/',
    '**/.wrangler/',
    '**/expo-env.d.ts',
    '**/worker-configuration.d.ts',
    'design/',
    'docs/',
    'temp/',
  ]),

  {
    linterOptions: {
      reportUnusedDisableDirectives: 'error',
      reportUnusedInlineConfigs: 'error',
    },
  },

  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  tseslint.configs.stylisticTypeChecked,
  importX.flatConfigs.recommended,
  importX.flatConfigs.typescript,

  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
        extraFileExtensions: ['.svelte'],
      },
    },
    settings: {
      'import-x/resolver-next': [
        createTypeScriptImportResolver({
          alwaysTryTypes: true,
          noWarnOnMultipleProjects: true,
          project: ['tsconfig.json', 'packages/*/tsconfig.json', 'apps/*/tsconfig.json'],
        }),
      ],
    },
    rules: {
      // Core
      eqeqeq: ['error', 'always'],
      'no-console': 'error',
      'no-param-reassign': 'error',
      'no-restricted-syntax': ['error', { selector: 'TSEnumDeclaration', message: 'Use a union of literals.' }],
      'no-throw-literal': 'off',
      'object-shorthand': 'error',
      'prefer-template': 'error',

      // TypeScript, beyond strict-type-checked (which already bans `any`, `!` and floating promises)
      '@typescript-eslint/ban-ts-comment': [
        'error',
        {
          'ts-check': false,
          'ts-expect-error': 'allow-with-description',
          'ts-ignore': true,
          'ts-nocheck': true,
          minimumDescriptionLength: 10,
        },
      ],
      '@typescript-eslint/consistent-type-assertions': [
        'error',
        { assertionStyle: 'as', objectLiteralTypeAssertions: 'never' },
      ],
      '@typescript-eslint/consistent-type-exports': ['error', { fixMixedExportsWithInlineTypeSpecifier: true }],
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'inline-type-imports' },
      ],
      '@typescript-eslint/method-signature-style': 'error',
      '@typescript-eslint/no-import-type-side-effects': 'error',
      '@typescript-eslint/no-unnecessary-qualifier': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          args: 'after-used',
          argsIgnorePattern: '^_',
          caughtErrors: 'all',
          caughtErrorsIgnorePattern: '^_',
          destructuredArrayIgnorePattern: '^_',
          ignoreRestSiblings: true,
          varsIgnorePattern: '^_',
        },
      ],
      '@typescript-eslint/no-useless-empty-export': 'error',
      '@typescript-eslint/only-throw-error': 'error',
      '@typescript-eslint/prefer-readonly': 'error',
      '@typescript-eslint/require-array-sort-compare': ['error', { ignoreStringArrays: true }],
      '@typescript-eslint/strict-boolean-expressions': [
        'error',
        { allowString: false, allowNumber: false, allowNullableObject: true },
      ],
      '@typescript-eslint/switch-exhaustiveness-check': [
        'error',
        { considerDefaultExhaustiveForUnions: true, requireDefaultForNonUnion: true },
      ],

      // Imports. TypeScript already checks that imports resolve and that names exist.
      'import-x/default': 'off',
      'import-x/named': 'off',
      'import-x/namespace': 'off',
      'import-x/no-named-as-default-member': 'off',
      'import-x/no-unresolved': 'off',
      'import-x/first': 'error',
      'import-x/newline-after-import': 'error',
      'import-x/no-cycle': 'error',
      'import-x/no-duplicates': ['error', { 'prefer-inline': true }],
      'import-x/no-mutable-exports': 'error',
      'import-x/no-self-import': 'error',
      'import-x/no-useless-path-segments': 'error',
      'import-x/order': [
        'error',
        {
          groups: ['builtin', 'external', 'internal', ['parent', 'sibling', 'index']],
          pathGroups: [
            { pattern: '@comandes/**', group: 'internal' },
            { pattern: '@/**', group: 'internal', position: 'after' },
          ],
          pathGroupsExcludedImportTypes: ['builtin'],
          'newlines-between': 'always',
          alphabetize: { order: 'asc', caseInsensitive: true },
        },
      ],
    },
  },

  // Each workspace declares what its code imports. The root's devDependencies (vitest, the tooling) count too, but
  // only in tests, configs and scripts.
  ...workspaces.map((dir): Linter.Config => ({
    files: dir === '.' ? ['*.ts', 'scripts/**/*.ts'] : [`${dir}/**/*.{ts,tsx,svelte}`],
    rules: {
      'import-x/no-extraneous-dependencies': [
        'error',
        {
          packageDir: [...new Set([join(import.meta.dirname, dir), import.meta.dirname])],
          devDependencies: [...tests, ...configFiles, ...devOnly],
          includeTypes: true,
        },
      ],
    },
  })),

  // JavaScript files (configs) aren't in a TypeScript project. `.cjs` is for configs loaded with `require` from an ESM
  // package (apps/member/fingerprint.config.cjs).
  {
    files: ['**/*.{js,cjs}'],
    extends: [tseslint.configs.disableTypeChecked],
  },
  {
    files: ['**/*.cjs'],
    languageOptions: { sourceType: 'commonjs', globals: globals.node },
  },

  // The shared packages: no Node, DOM-only or platform APIs in their sources.
  {
    files: sharedSources,
    rules: {
      'no-restricted-globals': ['error', 'process', 'Buffer', 'global', '__dirname', '__filename', 'require'],
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['node:*'], message: 'Shared packages run everywhere: no Node APIs in src/.' },
            {
              group: ['react', 'react-native', 'svelte', 'cloudflare:*'],
              message: 'Shared packages are platform-free.',
            },
          ],
        },
      ],
    },
  },

  // The Workers log through console (Workers observability).
  {
    files: ['apps/api/src/**/*.ts', 'apps/access-sync/src/**/*.ts', 'apps/updates/src/**/*.ts'],
    rules: { 'no-console': 'off' },
  },

  // The member app: React Native with the React Compiler.
  {
    files: memberSources,
    extends: [
      eslintReact.configs['strict-type-checked'],
      eslintReact.configs['disable-dom'],
      eslintReact.configs['disable-rsc'],
      eslintReact.configs['disable-conflict-eslint-plugin-react-hooks'],
      reactHooks.configs.flat['recommended-latest'],
      pluginQuery.configs['flat/recommended-strict'],
    ],
    languageOptions: {
      globals: { ...globals.browser },
    },
    rules: {
      // The React Compiler memoizes context values and default props itself.
      '@eslint-react/no-unstable-context-value': 'off',
      '@eslint-react/no-unstable-default-props': 'off',
      'no-restricted-syntax': ['error', ...memberRestrictions],
    },
  },
  {
    files: ['apps/member/src/**/*.{ts,tsx}'],
    ignores: ['apps/member/src/api/**'],
    rules: { 'no-restricted-syntax': ['error', ...memberRestrictions, ...noApiProse] },
  },

  // The customer app: Svelte 5.
  {
    files: customerSources,
    extends: [svelte.configs['flat/recommended']],
    languageOptions: {
      globals: { ...globals.browser },
    },
    rules: {
      'no-restricted-syntax': ['error', ...customerRestrictions],
      'svelte/block-lang': ['error', { script: 'ts', style: null }],
      'svelte/button-has-type': 'error',
      'svelte/no-target-blank': 'error',
      'svelte/require-each-key': 'error',
      'svelte/valid-compile': ['error', { ignoreWarnings: false }],
      // Svelte's subpath exports (svelte/motion, svelte/transition…) all resolve to one .d.ts, which import-x reads
      // as one module imported several times. The core rule compares the specifiers instead.
      'import-x/no-duplicates': 'off',
      'no-duplicate-imports': ['error', { allowSeparateTypeImports: true }],
    },
  },
  {
    files: ['apps/customer/src/**/*.{ts,svelte}'],
    ignores: ['apps/customer/src/lib/api/**', 'apps/customer/src/mocks/**'],
    rules: { 'no-restricted-syntax': ['error', ...customerRestrictions, ...noApiProse] },
  },
  {
    files: ['apps/customer/**/*.svelte', 'apps/customer/**/*.svelte.ts'],
    languageOptions: {
      parserOptions: {
        parser: tseslint.parser,
        svelteConfig,
      },
    },
  },

  // Tests
  {
    files: tests,
    extends: [vitest.configs.recommended],
    rules: {
      'vitest/consistent-test-it': ['error', { fn: 'it' }],
      'vitest/no-disabled-tests': 'error',
      'vitest/no-focused-tests': 'error',
      'vitest/require-to-throw-message': 'error',
    },
  },

  // typescript-eslint's no-unsafe-class-instance-assignment overflows the stack comparing the full oRPC router type
  // (114 procedures) in the Worker's handler setup. TypeScript itself checks these assignments; only this rule is off.
  {
    files: ['apps/api/src/app.ts'],
    rules: { '@typescript-eslint/no-unsafe-class-instance-assignment': 'off' },
  },

  // Node scripts print.
  {
    files: ['scripts/**/*.ts', 'packages/*/scripts/**/*.ts', 'apps/*/scripts/**/*.ts'],
    rules: { 'no-console': 'off' },
  },

  prettier,
  {
    rules: {
      curly: ['error', 'multi-line'],
    },
  },
);
