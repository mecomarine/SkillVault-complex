import { GUIDES_CATEGORY_A } from './guides-a.ts';
import { GUIDES_CATEGORY_B } from './guides-b.ts';
import { GUIDES_CATEGORY_C } from './guides-c.ts';
import { GUIDES_CATEGORY_D } from './guides-d.ts';
import { GUIDES_CATEGORY_E } from './guides-e.ts';
import { compileBlueprintToManuscript, type GuideBlueprint } from './types.ts';

export const ALL_50_GUIDES: GuideBlueprint[] = [
  ...GUIDES_CATEGORY_A,
  ...GUIDES_CATEGORY_B,
  ...GUIDES_CATEGORY_C,
  ...GUIDES_CATEGORY_D,
  ...GUIDES_CATEGORY_E,
];

export { compileBlueprintToManuscript, type GuideBlueprint };
