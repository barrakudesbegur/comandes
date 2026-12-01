import { z } from 'zod';

import { MAX_TABLE_LABEL_LENGTH, TABLE_SHAPES } from '@comandes/domain';

import { AreaId, exampleId, LandmarkId, MemberId, TableId, text, Version } from '../primitives.ts';
import { component } from '../registry.ts';

const coordinate = z.number().min(-100_000).max(100_000);
const size = z.number().gt(0).max(100_000);

export const TableLabel = z
  .string()
  .trim()
  .min(1)
  .max(MAX_TABLE_LABEL_LENGTH)
  .meta({ description: 'Short and unique within the event: a number, a word or an emoji.', examples: ['12', '🌵'] });

export const TableSummary = component(
  'TableSummary',
  z.object({ id: TableId, label: TableLabel, areaId: AreaId.exactOptional() }),
  { description: 'A table, for pickers and for showing the label of a saved table id.' },
);

export const AreaSummary = component('AreaSummary', z.object({ id: AreaId, label: text(40) }));

export const VenueTable = component(
  'VenueTable',
  z.object({
    id: TableId,
    label: TableLabel,
    shape: z.enum(TABLE_SHAPES),
    x: coordinate,
    y: coordinate,
    width: size,
    height: size,
    rotation: z.number().min(0).lt(360).meta({ description: 'Degrees, clockwise, about its centre.' }),
    areaId: AreaId.exactOptional(),
  }),
  { description: 'A table on the map. `x`, `y` is its centre, and it turns about its centre by `rotation`.' },
);

export const Landmark = component(
  'Landmark',
  z
    .object({
      id: LandmarkId,
      label: text(40),
      x: coordinate,
      y: coordinate,
      width: size.exactOptional().meta({ description: 'With `height`: the landmark is a band this wide.' }),
      height: size.exactOptional().meta({ description: 'With `width`: the landmark is a band this tall.' }),
      icon: text(40)
        .exactOptional()
        .meta({
          description:
            'Which icon to show: `bar`, `stage`, `prizes`, `entrance` or `wc` (the map builder saves these). ' +
            'Anything else, or none, shows a pin. `landmarkIcon` in @comandes/domain also reads the Catalan names ' +
            '(`barra`, `escenari`, `premis`, `entrada`, `lavabos`).',
          examples: ['bar', 'prizes'],
        }),
    })
    .refine((value) => value.height === undefined || value.width !== undefined, {
      error: 'A landmark has both a width and a height, or neither',
      path: ['width'],
    })
    .refine((value) => value.width === undefined || value.height !== undefined, {
      error: 'A landmark has both a width and a height, or neither',
      path: ['height'],
    }),
  {
    description:
      'A named place that helps people find their way: the bar, the stage, the entrance. Never a destination. ' +
      'Without a size, `x`, `y` is the point it marks: the centre of its label. With `width` and `height` (both or ' +
      'neither), it’s a band of that size centred on `x`, `y`, such as the stage along one side of the venue. ' +
      'Landmarks never turn.',
    examples: [
      { id: exampleId('landmark', 1), label: 'Escenari', x: 268, y: 28, width: 168, height: 40, icon: 'stage' },
      { id: exampleId('landmark', 2), label: 'Lavabos', x: 340, y: 200, icon: 'wc' },
    ],
  },
);

export const Area = component(
  'Area',
  z.object({ id: AreaId, label: text(40), x: coordinate, y: coordinate, width: size, height: size }),
  {
    description:
      'A named part of the map, such as «Carpa»: a rectangle from its top-left corner `x`, `y`. Never turned.',
  },
);

const venueMapContent = {
  width: size,
  height: size,
  tables: z.array(VenueTable).max(500),
  landmarks: z.array(Landmark).max(100),
  areas: z.array(Area).max(50),
};

const MAP_UNITS =
  'Coordinates are map units, as on a screen: from the top-left corner (0, 0) to (`width`, `height`), x to the right ' +
  'and y down. One unit draws as 1 px at zoom 1; there is no physical scale. Tables are placed by their centre, areas ' +
  'by their top-left corner, landmarks by their point (or their band’s centre).';

export const VenueMap = component('VenueMap', z.object({ ...venueMapContent, version: Version }), {
  description: `The whole venue map, saved whole with \`If-Match\`. ${MAP_UNITS}`,
});

export const TableGeometry = component(
  'TableGeometry',
  VenueTable.pick({ id: true, shape: true, x: true, y: true, width: true, height: true, rotation: true }),
  {
    description:
      'Where a table is drawn: its centre `x`, `y`, its size and its `rotation` (degrees, clockwise, about its ' +
      'centre). Its label and area are in `Tables.tables`, by `id`.',
  },
);

export const VenueMapGeometry = component(
  'VenueMapGeometry',
  z.object({
    width: size,
    height: size,
    tables: z.array(TableGeometry).max(500),
    landmarks: z.array(Landmark).max(100),
    areas: z.array(Area).max(50),
  }),
  {
    description:
      `The venue map to draw a table picker on: every table’s place, the landmarks and the areas, in the map’s own ` +
      `order (later ones drawn over earlier ones). ${MAP_UNITS}`,
  },
);

export const Tables = component(
  'Tables',
  z.object({
    tables: z.array(TableSummary),
    areas: z.array(AreaSummary),
    version: Version.meta({
      description:
        'The venue map’s version: it goes up with every save of the map. The public stream’s `venue_map.updated` ' +
        'carries the new one, and its `snapshot` the current one (`venueMapVersion`).',
    }),
    map: VenueMapGeometry,
  }),
  {
    description:
      'The event’s tables and areas, sorted by label, for pickers and for showing a saved table id’s label, and the ' +
      'map to draw them on.',
  },
);

export const VenueMapInput = component('VenueMapInput', z.object(venueMapContent), {
  strategy: 'input',
  description:
    'The whole map. Table ids are kept forever: give new tables a fresh 5-character id, and never reuse one. Labels ' +
    'must stay unique.',
});

export const Assignments = component(
  'Assignments',
  z.object({ assignments: z.array(z.object({ memberId: MemberId, tableIds: z.array(TableId) })) }),
  { description: 'Each member’s assigned tables: the tables they deliver to.' },
);

export const AssignmentInput = component(
  'AssignmentInput',
  z.object({ memberId: MemberId, tableIds: z.array(TableId).max(500) }),
  { strategy: 'input', description: 'Replaces that member’s assigned tables. An empty list clears them.' },
);
