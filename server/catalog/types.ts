import type { GeneratedGuideManuscript } from '../gemini.ts';

export type ProductFormat = 'pdf_guide' | 'digital_book' | 'both';

export interface GuideBlueprint {
  guideNumber: number;
  slug: string;
  title: string;
  subtitle: string;
  categorySlug: string;
  categoryCode: string;
  categoryName: string;
  subcategory?: string;
  productFormat?: ProductFormat;
  coverImage: string;
  coverPalette?: string;
  coverTemplate?: string;
  subcollection?: string;
  author?: string;
  priceNgn: number;
  priceUsd: number;
  priceGbp: number;
  isFeatured?: boolean;
  isFree?: boolean;
  description: string;
  whatYouLearn: string[];
  whoIsItFor: string[];
  disclaimer: string;
  introduction: string;
  frameworkSteps: Array<{ stage: string; detail: string }>;
  chapters: Array<{
    number: number;
    title: string;
    summary: string;
    keyTakeaways: string[];
    coreMechanism: string;
    implementationProtocol: string;
    extraParagraphs?: string[];
    bulletPoints: string[];
    checklist: string[];
    table: { headers: string[]; rows: string[][] };
    callout: { title: string; body: string };
  }>;
  illustrativeCaseStudy: {
    title: string;
    context: string;
    executionSteps: string[];
    realisticOutcomes: string;
  };
  actionPlan30Days: Array<{
    week: string;
    focus: string;
    tasks: string[];
  }>;
  conclusion: string;
  references: Array<{
    title: string;
    publisher: string;
    url: string;
    note: string;
  }>;
}

function summarizeTableRows(
  chapterTitle: string,
  table: { headers: string[]; rows: string[][] },
  seed: number
): string {
  if (!table?.rows?.length || !table?.headers?.length) return '';
  const leadPhrases = [
    `To see how ${chapterTitle} holds up in daily practice, compare each decision point across the criteria summarized in this chapter's matrix:`,
    `When deciding how to apply ${chapterTitle} under real constraints, examine how the main variables interact side by side:`,
    `Practitioners who work through ${chapterTitle} effectively track the specific trade-offs laid out below rather than guessing:`,
    `Before committing time or resources inside ${chapterTitle}, review each operational dimension carefully:`,
  ];
  const lines = table.rows.map((r) => {
    const parts = r.map((cell, i) => `${table.headers[i] || `Col ${i + 1}`}: ${cell}`);
    return parts.join(' — ');
  });
  return `${leadPhrases[seed % leadPhrases.length]} ${lines.join('. ')}.`;
}

function expandPracticalContext(
  bookTitle: string,
  ch: GuideBlueprint['chapters'][number],
  guideNumber: number
): [string, string] {
  const bulletsJoined = ch.bulletPoints.slice(0, 4).join('; ');
  const checkFirst = ch.checklist[0] || ch.keyTakeaways[0] || ch.title;
  const checkLast = ch.checklist[ch.checklist.length - 1] || ch.summary;
  const key0 = ch.keyTakeaways[0] || ch.summary;
  const key1 = ch.keyTakeaways[1] || checkLast;
  const seed = (guideNumber * 7 + ch.number * 3) % 5;

  const firstParagraphs = [
    `Applying ${ch.title} within ${bookTitle} starts with turning ${bulletsJoined} into observable habits rather than abstract goals. ${ch.callout.title}: ${ch.callout.body}`,
    `A frequent reason people stall at ${ch.title} is trying to skip directly to advanced polish before completing foundational steps like "${checkFirst}". Keep your workflow lightweight: document what you finish each day, test each assumption on a small scale, and verify "${checkLast}" before moving ahead.`,
    `Notice how the core elements of ${ch.title} reinforce one another: ${bulletsJoined}. By pairing clear standards (${ch.callout.title}) with a concrete verification step ("${checkFirst}"), you avoid hidden rework later in ${bookTitle}.`,
    `In everyday conditions, ${ch.title} works best when treated as a repeatable routine rather than a one-time burst of effort. Start by locking down "${checkFirst}", keep notes on friction points around ${bulletsJoined}, and measure completion using "${checkLast}".`,
    `When readers revisit ${bookTitle} weeks after finishing it, ${ch.title} is often where durable progress compounds. Focusing deliberately on ${bulletsJoined}—while honoring "${ch.callout.title}"—turns rough attempts into reliable execution.`,
  ];

  const secondParagraphs = [
    `To anchor "${key0}" in practice, schedule a dedicated review window specifically for ${ch.title} where you measure progress against "${key1}" instead of relying on memory. Keeping a brief working log next to your active files reveals small bottlenecks quickly while they are still inexpensive to fix.`,
    `In real working environments, translating "${key0}" into repeatable output depends on tightening handoffs around ${checkFirst}. Before declaring ${ch.title} finished inside ${bookTitle}, ask a colleague or conduct a cold self-audit using "${key1}" as your passing standard.`,
    `Sustained momentum across ${ch.title} comes from treating "${key0}" as a non-negotiable baseline while testing incremental upgrades around ${checkLast}. Over three or four weekly cycles, these small disciplined adjustments outperform sporadic burst effort.`,
    `When conditions get busy, protect the core intent of ${ch.title}: prioritize "${key0}" first, trim unessential clutter, and confirm "${key1}" with tangible evidence in your workspace rather than passive optimism.`,
    `A helpful habit as you conclude ${ch.title} is writing two brief sentences summarizing how "${key0}" changed your immediate next action, then linking that note directly to "${key1}" for your next weekly review in ${bookTitle}.`,
  ];

  return [firstParagraphs[seed], secondParagraphs[(seed + ch.number) % secondParagraphs.length]];
}

export function compileBlueprintToManuscript(bp: GuideBlueprint): GeneratedGuideManuscript {
  return {
    title: bp.title,
    subtitle: bp.subtitle,
    description: bp.description,
    whatYouLearn: bp.whatYouLearn,
    whoIsItFor: bp.whoIsItFor,
    disclaimer: bp.disclaimer,
    introduction: bp.introduction,
    chapters: bp.chapters.map((ch) => {
      const hasCustomExtra = Array.isArray(ch.extraParagraphs) && ch.extraParagraphs.length > 0;
      const tableProse = summarizeTableRows(ch.title, ch.table, bp.guideNumber + ch.number);
      const [practicalLead, practicalFollow] = expandPracticalContext(bp.title, ch, bp.guideNumber);

      const sec1Paragraphs = hasCustomExtra
        ? [ch.coreMechanism, ...(ch.extraParagraphs!.slice(0, 1)), ...(tableProse ? [tableProse] : [])]
        : [ch.coreMechanism, practicalLead, ...(tableProse ? [tableProse] : [])];

      const sec2Paragraphs = hasCustomExtra
        ? [ch.implementationProtocol, ...(ch.extraParagraphs!.slice(1))]
        : [ch.implementationProtocol, practicalFollow];

      return {
        number: ch.number,
        title: ch.title,
        summary: ch.summary,
        keyTakeaways: ch.keyTakeaways,
        sections: [
          {
            heading: `${ch.number}.1 Core Principles & Practical Mechanics`,
            paragraphs: sec1Paragraphs.filter(Boolean),
            bulletPoints: ch.bulletPoints,
            table: ch.table,
          },
          {
            heading: `${ch.number}.2 Step-by-Step Execution & Field Verification`,
            paragraphs: sec2Paragraphs.filter(Boolean),
            checklist: ch.checklist,
            callout: ch.callout,
          },
        ],
      };
    }),
    illustrativeCaseStudy: bp.illustrativeCaseStudy,
    actionPlan30Days: bp.actionPlan30Days,
    conclusion: bp.conclusion,
    references: bp.references,
  };
}
