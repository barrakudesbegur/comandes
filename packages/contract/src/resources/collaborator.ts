import { z } from 'zod';

import {
  COLLABORATOR_KINDS,
  MAX_ALLOWANCE,
  MAX_COLLABORATOR_NAME_LENGTH,
  MAX_COLLABORATOR_NOTE_LENGTH,
} from '@comandes/domain';

import { CollaboratorId, exampleId, text, Timestamp } from '../primitives.ts';
import { component } from '../registry.ts';

/**
 * Collaborators (domain.md › Collaborator): who helps make an event happen without being a member, such as the DJ,
 * the band, the stage crew or the town hall. A give-away can name one (`reason: 'collaborator'`), and what each one
 * was given is counted from the event's orders. Members only; customers and apps never see them.
 */

export const CollaboratorKind = component('CollaboratorKind', z.enum(COLLABORATOR_KINDS), {
  description: '«DJ», «Grup», «Muntatge», «Ajuntament» or «Altres».',
});

const allowance = z
  .int()
  .min(0)
  .max(MAX_ALLOWANCE)
  .meta({ description: 'How many free drinks (units) they may have. Going past it warns members, never refuses.' });

export const Collaborator = component(
  'Collaborator',
  z.object({
    id: CollaboratorId,
    name: z.string(),
    kind: CollaboratorKind,
    allowance: allowance.exactOptional().meta({ description: 'Absent: no limit.' }),
    note: z.string().exactOptional(),
    used: z
      .int()
      .min(0)
      .meta({
        description:
          'Units given away to them so far: the give-away lines naming them on orders placed and not cancelled, ' +
          'without removed lines. Worked out from the orders when read.',
      }),
    version: z.int().min(1).meta({ description: 'Goes up with every change to it (not with give-aways).' }),
    createdAt: Timestamp,
    updatedAt: Timestamp,
  }),
  {
    description: 'Someone who helps make the event happen, such as the DJ or the band, with their free drinks.',
    examples: [
      {
        id: exampleId('collaborator'),
        name: 'DJ Pau',
        kind: 'dj',
        allowance: 6,
        used: 2,
        version: 1,
        createdAt: '2026-12-27T19:00:00.000Z',
        updatedAt: '2026-12-27T19:00:00.000Z',
      },
    ],
  },
);

export const CollaboratorInput = component(
  'CollaboratorInput',
  z.object({
    name: text(MAX_COLLABORATOR_NAME_LENGTH).meta({ description: 'Unique in the event, case and accents aside.' }),
    kind: CollaboratorKind,
    allowance: allowance.exactOptional().meta({ description: 'Setting one needs a manager.' }),
    note: text(MAX_COLLABORATOR_NOTE_LENGTH).exactOptional(),
  }),
  {
    strategy: 'input',
    description:
      'A new collaborator. With a name and a kind it’s everyday work (the charge sheet’s quick «+ Nou»); with an ' +
      'allowance it needs a manager.',
    examples: [
      { name: 'DJ Pau', kind: 'dj', allowance: 6 },
      { name: 'Muntatge', kind: 'crew' },
    ],
  },
);

export const CollaboratorPatch = component(
  'CollaboratorPatch',
  z.object({
    name: text(MAX_COLLABORATOR_NAME_LENGTH).exactOptional(),
    kind: CollaboratorKind.exactOptional(),
    allowance: allowance.nullable().exactOptional().meta({ description: 'Absolute. `null`: no limit.' }),
    note: text(MAX_COLLABORATOR_NOTE_LENGTH).nullable().exactOptional().meta({ description: '`null` clears it.' }),
  }),
  {
    strategy: 'input',
    description: 'Absolute values: sending the same again changes nothing.',
    examples: [{ allowance: 8 }, { name: 'Els Catarres', kind: 'band' }],
  },
);
