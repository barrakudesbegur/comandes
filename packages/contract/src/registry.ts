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

export interface ComponentMeta {
  readonly description?: string;
  readonly examples?: readonly unknown[];
  readonly strategy?: 'input' | 'output';
}

export function component<T extends z.ZodType>(name: string, schema: T, meta: ComponentMeta = {}): T {
  if (registry.has(name)) throw new Error(`Two components are named ${name}`);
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
