import type { z } from 'zod';

/**
 * The named schemas of the API: each becomes `#/components/schemas/<Name>` in openapi.json and is referenced with
 * `$ref` wherever it's used. Register a schema once, with `component()`, and use the returned schema everywhere:
 * matching is by identity.
 */
export interface Component {
  readonly name: string;
  readonly schema: z.ZodType;
  /** `output` for resources the API returns, `input` for request bodies. Decides which side a `$ref` is used on. */
  readonly strategy: 'input' | 'output';
}

const registry = new Map<string, Component>();

/**
 * Throw on a duplicate component name except in an app's dev server, where Fast Refresh re-runs edited modules (Metro
 * sets `__DEV__`; Vite sets `import.meta.hot`).
 */
const STRICT_NAMES: boolean =
  Reflect.get(globalThis, '__DEV__') !== true && Reflect.get(import.meta, 'hot') === undefined;

export interface ComponentMeta {
  readonly description?: string;
  readonly examples?: readonly unknown[];
  readonly strategy?: 'input' | 'output';
}

/**
 * Marked free of side effects for bundlers: registering only matters to the openapi build, which imports every
 * route. A web app that bundles the contract (the customer app) can then drop the components it never uses.
 */
/* @__NO_SIDE_EFFECTS__ */
export function component<T extends z.ZodType>(name: string, schema: T, meta: ComponentMeta = {}): T {
  // In a dev server a re-registration replaces the entry: Fast Refresh re-runs a module that was edited.
  if (registry.has(name) && STRICT_NAMES) throw new Error(`Two components are named ${name}`);
  const { strategy = 'output', ...rest } = meta;
  const described =
    rest.description === undefined && rest.examples === undefined
      ? schema
      : schema.meta({
          ...(rest.description === undefined ? {} : { description: rest.description }),
          ...(rest.examples === undefined ? {} : { examples: [...rest.examples] }),
        });
  registry.set(name, { name, schema: described, strategy });
  return described;
}

export function components(): readonly Component[] {
  return [...registry.values()];
}
