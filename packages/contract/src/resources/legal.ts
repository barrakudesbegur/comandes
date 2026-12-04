import { z } from 'zod';

import { LEGAL_DOCUMENT_IDS, LEGAL_LANGUAGES } from '@comandes/domain';

import { component } from '../registry.ts';

export const LegalSpan = component(
  'LegalSpan',
  z.object({
    text: z.string().min(1),
    strong: z.literal(true).exactOptional().meta({ description: 'Bold.' }),
    href: z
      .string()
      .regex(/^(?:https?:\/\/|mailto:|tel:)\S+$/u)
      .exactOptional()
      .meta({ description: 'A link, always absolute: `https:` (or `http:`), `mailto:` or `tel:`.' }),
  }),
  { description: 'A run of text, maybe bold or a link. Join the spans of a block as they come: spacing is included.' },
);

const spans = z.array(LegalSpan).min(1);

export const LegalBlock = component(
  'LegalBlock',
  z.discriminatedUnion('type', [
    z.object({ type: z.literal('heading'), text: z.string().min(1) }),
    z.object({
      type: z.literal('paragraph'),
      spans,
      note: z.literal(true).exactOptional().meta({
        description: 'Says something is missing (the seller isn’t filled in yet): show it muted.',
      }),
    }),
    z.object({ type: z.literal('list'), items: z.array(spans).min(1).meta({ description: 'A bulleted list.' }) }),
    z.object({
      type: z.literal('facts'),
      items: z
        .array(z.object({ label: z.string().min(1), spans }))
        .min(1)
        .meta({ description: 'Labels and values: the seller’s name, NIF, address and contact.' }),
    }),
  ]),
  { description: 'One block of a legal text, in reading order. Unknown `type`s are announced before they appear.' },
);

export const LegalDocument = component(
  'LegalDocument',
  z.object({
    id: z.enum(LEGAL_DOCUMENT_IDS).meta({
      description: '`sale`: who sells and the terms of the sale (refunds included). `privacy`: the privacy policy.',
    }),
    title: z.string().min(1),
    language: z.enum(LEGAL_LANGUAGES),
    updatedOn: z.iso.date().meta({ description: 'When the text itself last changed. The seller’s details are live.' }),
    blocks: z.array(LegalBlock).min(1),
  }),
);

export const LegalTexts = component('LegalTexts', z.object({ documents: z.array(LegalDocument) }), {
  description:
    'The legal texts to show before paying, in order: who sells and the terms, then the privacy policy. Structured ' +
    'blocks, not HTML or markdown, so any app renders them without a parser. The same texts as the customer app’s ' +
    '«Qui ven» and «Privadesa» pages.',
  examples: [
    {
      documents: [
        {
          id: 'sale',
          title: 'Qui ven',
          language: 'ca',
          updatedOn: '2026-12-04',
          blocks: [
            {
              type: 'facts',
              items: [
                { label: 'Nom', spans: [{ text: 'Barrakudes' }] },
                { label: 'Contacte', spans: [{ text: 'hola@example.org', href: 'mailto:hola@example.org' }] },
              ],
            },
            { type: 'heading', text: 'La venda' },
            { type: 'paragraph', spans: [{ text: 'Els preus inclouen l’IVA.' }] },
          ],
        },
      ],
    },
  ],
});
