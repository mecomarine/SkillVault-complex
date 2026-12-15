import type { BookTopicSpec } from '../authoring-engine.ts';
import type { ProductFormat } from '../types.ts';

export interface CompactTopicRow {
  slug: string;
  title: string;
  subtitle: string;
  subcategory: string;
  topic: string;
  audience: string;
  tools: [string, string, string, string];
  outcomes: [string, string, string, string];
  mistakes: [string, string, string];
  isFree?: boolean;
  isFeatured?: boolean;
  format?: ProductFormat;
  priceNgn?: number;
}

const PALETTES = ['emerald', 'navy', 'gold', 'charcoal', 'teal'];
const TEMPLATES = ['editorial_folio', 'modern_geometry', 'bold_headline', 'minimal_studio'];

export function expandTopicRows(
  categorySlug: string,
  startNumber: number,
  rows: CompactTopicRow[]
): BookTopicSpec[] {
  return rows.map((row, idx) => {
    const guideNumber = startNumber + idx;
    // Assign varied authentic formats (~70% both, ~15% pdf_guide, ~15% digital_book) unless explicitly set
    let format: ProductFormat = row.format || 'both';
    if (!row.format) {
      if (guideNumber % 7 === 0) format = 'pdf_guide';
      else if (guideNumber % 7 === 4) format = 'digital_book';
      else format = 'both';
    }

    const isFree = Boolean(row.isFree || guideNumber % 19 === 0);
    const priceTier = [3500, 4500, 5000, 6000, 7500][guideNumber % 5];
    const priceNgn = isFree ? 0 : row.priceNgn ?? priceTier;

    return {
      guideNumber,
      slug: row.slug,
      title: row.title,
      subtitle: row.subtitle,
      categorySlug,
      subcategory: row.subcategory,
      format,
      isFree,
      isFeatured: Boolean(row.isFeatured),
      priceNgn,
      coverPalette: PALETTES[guideNumber % PALETTES.length],
      coverTemplate: TEMPLATES[guideNumber % TEMPLATES.length],
      topic: row.topic,
      audience: row.audience,
      tools: row.tools,
      outcomes: row.outcomes,
      mistakes: row.mistakes,
    };
  });
}
