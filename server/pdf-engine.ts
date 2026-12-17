import fs from 'fs';
import path from 'path';
import PDFDocument from 'pdfkit';
import type { GeneratedGuideManuscript } from './gemini.ts';
import { PDF_STORAGE_DIR } from './storage.ts';
import { resolveConfinedPath, sanitizeExternalUrl } from './security.ts';

export interface PdfRenderInput {
  slug: string;
  guideNumber: number;
  categoryCode: string;
  categoryName: string;
  coverPalette?: string;
  author?: string;
  manuscript: GeneratedGuideManuscript;
  frameworkSteps?: Array<{ stage: string; detail: string }>;
}

export interface PdfRenderOutput {
  filename: string;
  storagePath: string;
  pageCount: number;
  sizeBytes: number;
}

const COLORS = {
  emeraldDeep: '#085340',
  emeraldAccent: '#0D7A5F',
  ink: '#111B2E',
  slate: '#334155',
  muted: '#64748B',
  cream: '#FAF7F2',
  sand: '#F2ECE1',
  border: '#DCD4C6',
  gold: '#B68425',
  goldLight: '#DFC793',
  white: '#FFFFFF',
};

const COVER_PALETTE_HEX: Record<string, { bg: string; accent: string; sub: string }> = {
  emerald: { bg: '#085340', accent: '#DFC793', sub: '#B8DEC9' },
  navy: { bg: '#111B2E', accent: '#DFC793', sub: '#CBD5E1' },
  gold: { bg: '#5C4313', accent: '#F6E3B4', sub: '#EAD8B1' },
  charcoal: { bg: '#1F2937', accent: '#E5C687', sub: '#D1D5DB' },
  teal: { bg: '#0F4C5C', accent: '#F2D399', sub: '#C2E5EC' },
};

const PAGE_W = 595.28; // A4 width in pt
const PAGE_H = 841.89; // A4 height in pt
const MARGIN_X = 52;
const CONTENT_W = PAGE_W - MARGIN_X * 2;
const TOP_Y = 66;
const BOTTOM_Y = PAGE_H - 64;

function ensureSpace(doc: PDFKit.PDFDocument, neededHeight: number): boolean {
  if (doc.y + neededHeight > BOTTOM_Y) {
    doc.addPage();
    doc.y = TOP_Y;
    return true;
  }
  return false;
}

function drawSectionBanner(doc: PDFKit.PDFDocument, label: string, title: string, subtitle?: string) {
  ensureSpace(doc, 90);
  const startY = doc.y;
  doc.save();
  doc.roundedRect(MARGIN_X, startY, CONTENT_W, subtitle ? 64 : 46, 4).fill(COLORS.emeraldDeep);
  doc.fillColor(COLORS.goldLight).font('Helvetica-Bold').fontSize(8.5).text(label.toUpperCase(), MARGIN_X + 16, startY + 11, {
    width: CONTENT_W - 32,
    characterSpacing: 1.2,
  });
  doc.fillColor(COLORS.white).font('Times-Bold').fontSize(15).text(title, MARGIN_X + 16, startY + 24, {
    width: CONTENT_W - 32,
  });
  if (subtitle) {
    doc.fillColor('#D3E8DF').font('Helvetica').fontSize(9.5).text(subtitle, MARGIN_X + 16, startY + 44, {
      width: CONTENT_W - 32,
    });
  }
  doc.restore();
  doc.y = startY + (subtitle ? 76 : 58);
}

function drawCallout(doc: PDFKit.PDFDocument, title: string, body: string, tone: 'emerald' | 'sand' = 'sand') {
  doc.font('Helvetica').fontSize(10);
  const bodyH = doc.heightOfString(body, { width: CONTENT_W - 32, lineGap: 3 });
  const boxH = Math.max(54, bodyH + 38);
  ensureSpace(doc, boxH + 12);
  const y = doc.y;

  doc.save();
  doc.roundedRect(MARGIN_X, y, CONTENT_W, boxH, 4)
    .fillAndStroke(tone === 'emerald' ? '#EAF4F0' : COLORS.sand, COLORS.border);
  doc.fillColor(COLORS.emeraldDeep).font('Helvetica-Bold').fontSize(9.5).text(title, MARGIN_X + 16, y + 12, {
    width: CONTENT_W - 32,
  });
  doc.fillColor(COLORS.ink).font('Helvetica').fontSize(10).text(body, MARGIN_X + 16, y + 27, {
    width: CONTENT_W - 32,
    lineGap: 3,
  });
  doc.restore();
  doc.y = y + boxH + 12;
}

function drawTable(doc: PDFKit.PDFDocument, headers: string[], rows: string[][]) {
  if (!headers.length || !rows.length) return;
  const colCount = headers.length;
  const colW = CONTENT_W / colCount;
  const cellPad = 7;

  const measureRowHeight = (cells: string[], fontSize: number) => {
    doc.font('Helvetica').fontSize(fontSize);
    let maxH = 20;
    for (let i = 0; i < colCount; i++) {
      const txt = String(cells[i] || '');
      const h = doc.heightOfString(txt, { width: colW - cellPad * 2, lineGap: 2 });
      if (h + cellPad * 2 > maxH) maxH = h + cellPad * 2;
    }
    return maxH;
  };

  const headerH = measureRowHeight(headers, 9);
  ensureSpace(doc, headerH + 34);

  const drawHeader = () => {
    const y = doc.y;
    doc.save();
    doc.rect(MARGIN_X, y, CONTENT_W, headerH).fill(COLORS.ink);
    doc.fillColor(COLORS.white).font('Helvetica-Bold').fontSize(9);
    for (let i = 0; i < colCount; i++) {
      doc.text(headers[i], MARGIN_X + i * colW + cellPad, y + cellPad, {
        width: colW - cellPad * 2,
      });
    }
    doc.restore();
    doc.y = y + headerH;
  };

  drawHeader();

  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    const rowH = measureRowHeight(row, 9);
    if (doc.y + rowH > BOTTOM_Y) {
      doc.addPage();
      doc.y = TOP_Y;
      drawHeader();
    }
    const y = doc.y;
    doc.save();
    doc.rect(MARGIN_X, y, CONTENT_W, rowH)
      .fillAndStroke(r % 2 === 0 ? COLORS.white : COLORS.cream, COLORS.border);
    doc.fillColor(COLORS.slate).font('Helvetica').fontSize(9);
    for (let i = 0; i < colCount; i++) {
      doc.text(String(row[i] || ''), MARGIN_X + i * colW + cellPad, y + cellPad, {
        width: colW - cellPad * 2,
        lineGap: 2,
      });
    }
    doc.restore();
    doc.y = y + rowH;
  }
  doc.y += 12;
}

function drawFrameworkDiagram(doc: PDFKit.PDFDocument, steps: Array<{ stage: string; detail: string }>) {
  if (!steps.length) return;
  const count = Math.min(4, steps.length);
  const gap = 10;
  const boxW = (CONTENT_W - gap * (count - 1)) / count;
  const boxH = 108;
  ensureSpace(doc, boxH + 32);

  const startY = doc.y;
  doc.fillColor(COLORS.emeraldDeep).font('Helvetica-Bold').fontSize(10).text('EXECUTION ARCHITECTURE DIAGRAM', MARGIN_X, startY);
  const diagramY = startY + 18;

  for (let i = 0; i < count; i++) {
    const x = MARGIN_X + i * (boxW + gap);
    doc.save();
    doc.roundedRect(x, diagramY, boxW, boxH, 4).fillAndStroke(COLORS.cream, COLORS.emeraldAccent);
    doc.rect(x, diagramY, boxW, 24).fill(COLORS.emeraldDeep);
    doc.fillColor(COLORS.goldLight).font('Helvetica-Bold').fontSize(8).text(`STAGE 0${i + 1}`, x + 8, diagramY + 8, {
      width: boxW - 16,
    });
    doc.fillColor(COLORS.ink).font('Helvetica-Bold').fontSize(9).text(steps[i].stage, x + 8, diagramY + 32, {
      width: boxW - 16,
    });
    doc.fillColor(COLORS.slate).font('Helvetica').fontSize(8).text(steps[i].detail, x + 8, diagramY + 56, {
      width: boxW - 16,
      lineGap: 1.5,
    });
    if (i < count - 1) {
      const ax = x + boxW + 2;
      const ay = diagramY + boxH / 2;
      doc.moveTo(ax, ay).lineTo(ax + gap - 4, ay).strokeColor(COLORS.gold).lineWidth(1.5).stroke();
    }
    doc.restore();
  }
  doc.y = diagramY + boxH + 16;
}

export async function renderGuidePdf(input: PdfRenderInput): Promise<PdfRenderOutput> {
  const filename = `${input.slug}.pdf`;
  const storagePath = resolveConfinedPath(PDF_STORAGE_DIR, filename);

  const doc = new PDFDocument({
    size: 'A4',
    margins: { top: TOP_Y, bottom: 60, left: MARGIN_X, right: MARGIN_X },
    bufferPages: true,
    info: {
      Title: input.manuscript.title,
      Author: input.author || 'SkillVault Editorial Publishing',
      Subject: input.categoryName,
      Keywords: `SkillVault, ${input.categoryName}, Digital Guide`,
      Creator: 'SkillVault Publishing Engine',
    },
  });

  const chunks: Buffer[] = [];
  doc.on('data', (chunk: Buffer) => chunks.push(chunk));

  const donePromise = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  // =========================================================================
  // PAGE 1: COVER PAGE
  // =========================================================================
  const coverStyle = COVER_PALETTE_HEX[input.coverPalette || 'emerald'] || COVER_PALETTE_HEX.emerald;
  doc.save();
  doc.rect(0, 0, PAGE_W, PAGE_H).fill(coverStyle.bg);
  // Subtle architectural framing border in burnished gold
  doc.rect(28, 28, PAGE_W - 56, PAGE_H - 56).lineWidth(1.2).strokeColor(COLORS.gold).stroke();
  doc.rect(36, 36, PAGE_W - 72, PAGE_H - 72).lineWidth(0.4).strokeColor(coverStyle.accent).stroke();

  // Top Masthead
  doc.fillColor(coverStyle.accent).font('Helvetica-Bold').fontSize(10).text('SKILLVAULT PUBLISHING HOUSE', 56, 62, {
    characterSpacing: 2.2,
  });
  doc.fillColor(coverStyle.sub).font('Helvetica').fontSize(9).text(`CATEGORY ${input.categoryCode}  ·  ${input.categoryName.toUpperCase()}`, 56, 80, {
    width: PAGE_W - 190,
    characterSpacing: 1,
  });

  // Geometric Editorial Emblem
  const cx = PAGE_W - 120;
  const cy = 148;
  doc.circle(cx, cy, 42).lineWidth(1).strokeColor(COLORS.gold).stroke();
  doc.circle(cx, cy, 30).lineWidth(0.6).strokeColor(coverStyle.accent).stroke();
  doc.moveTo(cx - 42, cy).lineTo(cx + 42, cy).strokeColor(COLORS.gold).stroke();
  doc.moveTo(cx, cy - 42).lineTo(cx, cy + 42).strokeColor(COLORS.gold).stroke();

  // Main Title Panel
  doc.fillColor(coverStyle.accent).font('Helvetica-Bold').fontSize(11).text(`VOLUME ${String(input.guideNumber).padStart(3, '0')}  ·  PRACTICAL MANUAL`, 56, 238, {
    characterSpacing: 1.4,
  });
  const titleFontSize = input.manuscript.title.length > 62 ? 26 : 30;
  doc.fillColor(COLORS.white).font('Times-Bold').fontSize(titleFontSize).text(input.manuscript.title, 56, 268, {
    width: PAGE_W - 112,
    lineGap: 4,
  });

  const afterTitleY = Math.min(Math.max(doc.y + 18, 390), PAGE_H - 250);
  doc.moveTo(56, afterTitleY).lineTo(180, afterTitleY).lineWidth(2).strokeColor(COLORS.gold).stroke();

  doc.fillColor('#E6F2EC').font('Helvetica').fontSize(13).text(input.manuscript.subtitle, 56, afterTitleY + 20, {
    width: PAGE_W - 112,
    lineGap: 4,
  });

  // Cover bottom strip
  doc.rect(36, PAGE_H - 164, PAGE_W - 72, 128).fill(COLORS.ink);
  doc.fillColor(coverStyle.accent).font('Helvetica-Bold').fontSize(9.5).text('RESEARCH-BACKED  ·  STEP-BY-STEP FRAMEWORKS  ·  ACTIONABLE CHECKLISTS', 56, PAGE_H - 138, {
    width: PAGE_W - 112,
    characterSpacing: 0.8,
  });
  doc.fillColor(COLORS.white).font('Times-Roman').fontSize(12).text(`SkillVault — ${input.author || 'No Knowledge Is a Waste'}`, 56, PAGE_H - 108);
  doc.fillColor('#9AA5B4').font('Helvetica').fontSize(9).text('Verified Digital Edition  ·  Prepared for Practical Implementation', 56, PAGE_H - 86);
  doc.restore();

  // =========================================================================
  // PAGE 2: COPYRIGHT, LICENSE & DISCLAIMER
  // =========================================================================
  doc.addPage();
  doc.y = TOP_Y;
  doc.fillColor(COLORS.emeraldDeep).font('Times-Bold').fontSize(20).text('Edition Information & Notice', MARGIN_X, doc.y);
  doc.moveDown(0.5);
  doc.moveTo(MARGIN_X, doc.y).lineTo(PAGE_W - MARGIN_X, doc.y).lineWidth(0.75).strokeColor(COLORS.border).stroke();
  doc.moveDown(1);

  const metaLines = [
    `Title: ${input.manuscript.title}`,
    `Subtitle: ${input.manuscript.subtitle}`,
    `Series: SkillVault Practical Knowledge Library — Category ${input.categoryCode}: ${input.categoryName}`,
    `Edition Number: Volume ${String(input.guideNumber).padStart(3, '0')}`,
    `Author / Desk: ${input.author || 'SkillVault Editorial Team'}`,
    `Publisher: SkillVault Digital Publishing ("No Knowledge Is a Waste")`,
    `License: Single-Buyer Personal & Professional Reference License`,
  ];
  for (const line of metaLines) {
    doc.fillColor(COLORS.ink).font('Helvetica').fontSize(10).text(line, { lineGap: 4 });
  }
  doc.moveDown(1.2);

  drawCallout(
    doc,
    'Editorial Integrity & Evidence Standard',
    'This manual prioritizes verifiable procedures, official documentation, and established industry frameworks. Any illustrative scenarios or worked examples included for teaching clarity are explicitly labeled as illustrative and do not represent guaranteed outcomes or verified client testimonials.',
    'emerald'
  );

  drawCallout(
    doc,
    'Important Notice & Disclaimer',
    input.manuscript.disclaimer ||
      'This publication is provided strictly for educational and informational purposes. It does not constitute licensed financial, legal, tax, or investment advice. Outcomes depend on individual execution, market conditions, regulatory compliance, and continued skill development.',
    'sand'
  );

  doc.fillColor(COLORS.slate).font('Helvetica').fontSize(9.5).text(
    'All rights reserved. Unauthorized mass redistribution, resale, or automated scraping of this publication without written permission from SkillVault is prohibited.',
    { lineGap: 3 }
  );

  // =========================================================================
  // PAGE 3: TABLE OF CONTENTS PLACEHOLDER (FILLED AFTER RENDERING)
  // =========================================================================
  doc.addPage();
  const tocPageNumber = doc.bufferedPageRange().count - 1; // 0-indexed page index
  doc.fillColor(COLORS.emeraldDeep).font('Times-Bold').fontSize(22).text('Table of Contents', MARGIN_X, TOP_Y);
  doc.fillColor(COLORS.muted).font('Helvetica').fontSize(9.5).text('Select any chapter title below to jump directly to that section.', MARGIN_X, TOP_Y + 28);

  // =========================================================================
  // PAGE 4: EXECUTIVE INTRODUCTION & AUDIENCE
  // =========================================================================
  doc.addPage();
  doc.y = TOP_Y;
  const introPageIdx = doc.bufferedPageRange().count - 1;
  doc.addNamedDestination('intro');
  doc.outline.addItem('Executive Introduction & Framework');

  drawSectionBanner(doc, 'Orientation', 'Executive Introduction & Reader Roadmap', 'Scope, learning objectives, and system architecture');
  doc.fillColor(COLORS.ink).font('Helvetica').fontSize(10.5).text(input.manuscript.introduction, {
    width: CONTENT_W,
    lineGap: 4,
  });
  doc.moveDown(1);

  doc.fillColor(COLORS.emeraldDeep).font('Times-Bold').fontSize(13).text('What You Will Learn in This Guide');
  doc.moveDown(0.4);
  for (const item of input.manuscript.whatYouLearn) {
    ensureSpace(doc, 22);
    doc.fillColor(COLORS.ink).font('Helvetica').fontSize(10).text(`•  ${item}`, { width: CONTENT_W, indent: 8, lineGap: 3 });
  }
  doc.moveDown(0.9);

  doc.fillColor(COLORS.emeraldDeep).font('Times-Bold').fontSize(13).text('Who This Guide Is Designed For');
  doc.moveDown(0.4);
  for (const item of input.manuscript.whoIsItFor) {
    ensureSpace(doc, 22);
    doc.fillColor(COLORS.ink).font('Helvetica').fontSize(10).text(`•  ${item}`, { width: CONTENT_W, indent: 8, lineGap: 3 });
  }
  doc.moveDown(1);

  if (input.frameworkSteps && input.frameworkSteps.length > 0) {
    drawFrameworkDiagram(doc, input.frameworkSteps);
  }

  // =========================================================================
  // CHAPTERS 1..N
  // =========================================================================
  const tocEntries: Array<{ label: string; title: string; pageIndex: number; destName: string }> = [
    { label: '00', title: 'Executive Introduction & Framework', pageIndex: introPageIdx, destName: 'intro' },
  ];

  for (const chapter of input.manuscript.chapters) {
    doc.addPage();
    doc.y = TOP_Y;
    const chapPageIdx = doc.bufferedPageRange().count - 1;
    const destName = `chapter_${chapter.number}`;
    doc.addNamedDestination(destName);
    doc.outline.addItem(`Chapter ${chapter.number}: ${chapter.title}`);

    tocEntries.push({
      label: String(chapter.number).padStart(2, '0'),
      title: chapter.title,
      pageIndex: chapPageIdx,
      destName,
    });

    drawSectionBanner(doc, `Chapter ${String(chapter.number).padStart(2, '0')}`, chapter.title, chapter.summary);

    if (chapter.keyTakeaways?.length) {
      drawCallout(
        doc,
        'Chapter Key Takeaways',
        chapter.keyTakeaways.map((k, idx) => `${idx + 1}. ${k}`).join('\n'),
        'emerald'
      );
    }

    for (const sec of chapter.sections) {
      ensureSpace(doc, 54);
      doc.fillColor(COLORS.emeraldDeep).font('Times-Bold').fontSize(14).text(sec.heading, MARGIN_X, doc.y, {
        width: CONTENT_W,
      });
      doc.moveDown(0.45);

      for (const p of sec.paragraphs || []) {
        doc.font('Helvetica').fontSize(10.8);
        const h = doc.heightOfString(p, { width: CONTENT_W, lineGap: 4.5 });
        ensureSpace(doc, Math.min(h, 130) + 12);
        doc.fillColor(COLORS.ink).font('Helvetica').fontSize(10.8).text(p, MARGIN_X, doc.y, {
          width: CONTENT_W,
          lineGap: 4.5,
        });
        doc.moveDown(0.75);
      }

      if (sec.bulletPoints?.length) {
        for (const bp of sec.bulletPoints) {
          ensureSpace(doc, 28);
          doc.fillColor(COLORS.slate).font('Helvetica').fontSize(10.2).text(`–  ${bp}`, MARGIN_X + 10, doc.y, {
            width: CONTENT_W - 14,
            lineGap: 3.5,
          });
          doc.moveDown(0.32);
        }
        doc.moveDown(0.55);
      }

      if (sec.table && sec.table.headers?.length && sec.table.rows?.length) {
        drawTable(doc, sec.table.headers, sec.table.rows);
      }

      if (sec.checklist?.length) {
        ensureSpace(doc, 48);
        doc.fillColor(COLORS.emeraldDeep).font('Helvetica-Bold').fontSize(9.5).text('ACTION CHECKLIST', MARGIN_X, doc.y);
        doc.moveDown(0.35);
        for (const item of sec.checklist) {
          ensureSpace(doc, 26);
          const cyBox = doc.y + 2;
          doc.save();
          doc.rect(MARGIN_X + 4, cyBox, 9, 9).lineWidth(0.9).strokeColor(COLORS.emeraldAccent).stroke();
          doc.restore();
          doc.fillColor(COLORS.ink).font('Helvetica').fontSize(10).text(item, MARGIN_X + 20, doc.y, {
            width: CONTENT_W - 22,
            lineGap: 3,
          });
          doc.moveDown(0.32);
        }
        doc.moveDown(0.6);
      }

      if (sec.callout) {
        drawCallout(doc, sec.callout.title, sec.callout.body, 'sand');
      }
    }
  }

  // =========================================================================
  // ILLUSTRATIVE CASE STUDY
  // =========================================================================
  doc.addPage();
  doc.y = TOP_Y;
  const casePageIdx = doc.bufferedPageRange().count - 1;
  doc.addNamedDestination('case_study');
  doc.outline.addItem('Illustrative Case Study');
  tocEntries.push({
    label: 'CS',
    title: `Illustrative Case Study: ${input.manuscript.illustrativeCaseStudy.title}`,
    pageIndex: casePageIdx,
    destName: 'case_study',
  });

  drawSectionBanner(
    doc,
    'Illustrative Example',
    input.manuscript.illustrativeCaseStudy.title,
    'Clearly labeled illustrative scenario demonstrating workflow execution'
  );

  drawCallout(
    doc,
    'Illustrative Scenario Notice',
    'This case study is a structured educational illustration modeled on realistic operational constraints. It is not a claim of guaranteed financial results or a verified customer testimonial.',
    'sand'
  );

  doc.fillColor(COLORS.ink).font('Helvetica').fontSize(10.8).text(input.manuscript.illustrativeCaseStudy.context, {
    width: CONTENT_W,
    lineGap: 4.5,
  });
  doc.moveDown(1);

  doc.fillColor(COLORS.emeraldDeep).font('Times-Bold').fontSize(13.5).text('Step-by-Step Execution Sequence');
  doc.moveDown(0.5);
  input.manuscript.illustrativeCaseStudy.executionSteps.forEach((step, idx) => {
    ensureSpace(doc, 30);
    doc.fillColor(COLORS.ink).font('Helvetica').fontSize(10.3).text(`${idx + 1}. ${step}`, MARGIN_X + 6, doc.y, {
      width: CONTENT_W - 10,
      lineGap: 3.5,
    });
    doc.moveDown(0.45);
  });

  doc.moveDown(0.6);
  drawCallout(doc, 'Observed Operational Lesson & Realistic Outcomes', input.manuscript.illustrativeCaseStudy.realisticOutcomes, 'emerald');

  // =========================================================================
  // 30-DAY EXECUTION ROADMAP & COMPETENCY SCORECARD
  // =========================================================================
  doc.addPage();
  doc.y = TOP_Y;
  const planPageIdx = doc.bufferedPageRange().count - 1;
  doc.addNamedDestination('action_plan');
  doc.outline.addItem('30-Day Implementation Roadmap');
  tocEntries.push({
    label: 'AP',
    title: '30-Day Implementation Roadmap & Audit Scorecard',
    pageIndex: planPageIdx,
    destName: 'action_plan',
  });

  drawSectionBanner(doc, 'Execution Plan', '30-Day Implementation Roadmap', 'Weekly milestones, deliverables, and readiness review');
  drawTable(
    doc,
    ['Timeline', 'Primary Focus', 'Concrete Deliverables & Actions'],
    input.manuscript.actionPlan30Days.map((w) => [w.week, w.focus, w.tasks.map((t) => `• ${t}`).join('\n')])
  );

  doc.moveDown(0.5);
  ensureSpace(doc, 160);
  doc.fillColor(COLORS.emeraldDeep).font('Times-Bold').fontSize(14).text('Applied Competency & Readiness Scorecard');
  doc.moveDown(0.35);
  doc.fillColor(COLORS.slate).font('Helvetica').fontSize(9.8).text(
    'Use this scorecard after reading all chapters to verify practical mastery through tangible work artifacts rather than passive reading alone.',
    { width: CONTENT_W, lineGap: 3 }
  );
  doc.moveDown(0.5);
  drawTable(
    doc,
    ['Core Competency Objective', 'Recommended Proof Artifact', 'Status'],
    input.manuscript.whatYouLearn.map((obj, idx) => [
      `${idx + 1}. ${obj}`,
      'Documented checklist, worksheet, or live output saved in workspace',
      '[  ] Complete',
    ])
  );

  // =========================================================================
  // CONCLUSION & OFFICIAL REFERENCES
  // =========================================================================
  doc.addPage();
  doc.y = TOP_Y;
  const refPageIdx = doc.bufferedPageRange().count - 1;
  doc.addNamedDestination('references');
  doc.outline.addItem('Conclusion & Official References');
  tocEntries.push({
    label: 'RF',
    title: 'Conclusion & Official References',
    pageIndex: refPageIdx,
    destName: 'references',
  });

  drawSectionBanner(doc, 'Closing & Sources', 'Conclusion & Verified Reference Directory', 'Official documentation, institutions, and authoritative tools');
  doc.fillColor(COLORS.ink).font('Helvetica').fontSize(10.8).text(input.manuscript.conclusion, {
    width: CONTENT_W,
    lineGap: 4.5,
  });
  doc.moveDown(1.2);

  doc.fillColor(COLORS.emeraldDeep).font('Times-Bold').fontSize(14).text('References & Official Resources');
  doc.moveDown(0.5);

  for (const ref of input.manuscript.references) {
    ensureSpace(doc, 48);
    const safeUrl = sanitizeExternalUrl(ref.url);
    doc.fillColor(COLORS.ink).font('Helvetica-Bold').fontSize(10).text(`${ref.title} — ${ref.publisher}`, {
      width: CONTENT_W,
    });
    if (safeUrl) {
      doc.fillColor(COLORS.emeraldAccent).font('Helvetica').fontSize(9).text(safeUrl, {
        width: CONTENT_W,
        link: safeUrl,
        underline: true,
      });
    }
    if (ref.note) {
      doc.fillColor(COLORS.slate).font('Helvetica').fontSize(9).text(ref.note, {
        width: CONTENT_W,
        lineGap: 2,
      });
    }
    doc.moveDown(0.6);
  }

  // =========================================================================
  // POST-PROCESS: FILL TABLE OF CONTENTS + RUNNING HEADERS / FOOTERS
  // =========================================================================
  const totalPages = doc.bufferedPageRange().count;

  // Fill TOC page with dynamic row pitch so all entries fit cleanly without clipping
  doc.switchToPage(tocPageNumber);
  const origTocBottom = doc.page.margins.bottom;
  doc.page.margins.bottom = 0;
  let tocY = TOP_Y + 60;
  const availableTocHeight = Math.max(240, PAGE_H - 72 - tocY);
  const tocPitch = tocEntries.length > 0 ? Math.min(27, Math.max(16, Math.floor(availableTocHeight / tocEntries.length))) : 27;
  const compactToc = tocPitch < 22;
  for (const entry of tocEntries) {
    if (tocY > PAGE_H - 58) break;
    const displayPage = entry.pageIndex + 1;
    doc.save();
    doc.fillColor(COLORS.gold).font('Helvetica-Bold').fontSize(compactToc ? 8.5 : 9.5).text(entry.label, MARGIN_X, tocY, { width: 26, lineBreak: false });
    doc.fillColor(COLORS.ink).font('Helvetica-Bold').fontSize(compactToc ? 9.5 : 10.5).text(entry.title, MARGIN_X + 32, tocY, {
      width: CONTENT_W - 84,
      goTo: entry.destName,
      lineBreak: false,
      ellipsis: true,
    });
    doc.fillColor(COLORS.emeraldDeep).font('Helvetica-Bold').fontSize(compactToc ? 9 : 10).text(String(displayPage), PAGE_W - MARGIN_X - 40, tocY, {
      width: 40,
      align: 'right',
      goTo: entry.destName,
      lineBreak: false,
    });
    doc.moveTo(MARGIN_X, tocY + (compactToc ? 13 : 18)).lineTo(PAGE_W - MARGIN_X, tocY + (compactToc ? 13 : 18)).lineWidth(0.4).strokeColor(COLORS.border).stroke();
    doc.restore();
    tocY += tocPitch;
  }
  doc.page.margins.bottom = origTocBottom;

  // Add running headers & page numbers to interior pages (pages 2..N)
  for (let i = 1; i < totalPages; i++) {
    doc.switchToPage(i);
    const savedTop = doc.page.margins.top;
    const savedBottom = doc.page.margins.bottom;
    doc.page.margins.top = 0;
    doc.page.margins.bottom = 0;
    doc.save();
    // Header line
    doc.fillColor(COLORS.muted).font('Helvetica').fontSize(8).text(
      `SKILLVAULT  ·  ${input.manuscript.title.slice(0, 68)}`,
      MARGIN_X,
      30,
      { width: CONTENT_W, align: 'left', lineBreak: false }
    );
    doc.moveTo(MARGIN_X, 44).lineTo(PAGE_W - MARGIN_X, 44).lineWidth(0.5).strokeColor(COLORS.border).stroke();

    // Footer line
    doc.moveTo(MARGIN_X, PAGE_H - 46).lineTo(PAGE_W - MARGIN_X, PAGE_H - 46).lineWidth(0.5).strokeColor(COLORS.border).stroke();
    doc.fillColor(COLORS.muted).font('Helvetica').fontSize(8).text(
      'SkillVault Digital Knowledge Library  ·  No Knowledge Is a Waste',
      MARGIN_X,
      PAGE_H - 38,
      { width: CONTENT_W - 90, align: 'left', lineBreak: false }
    );
    doc.fillColor(COLORS.ink).font('Helvetica-Bold').fontSize(8.5).text(
      `Page ${i + 1} of ${totalPages}`,
      PAGE_W - MARGIN_X - 80,
      PAGE_H - 38,
      { width: 80, align: 'right', lineBreak: false }
    );
    doc.restore();
    doc.page.margins.top = savedTop;
    doc.page.margins.bottom = savedBottom;
  }

  doc.end();
  const pdfBuffer = await donePromise;
  fs.writeFileSync(storagePath, pdfBuffer);

  return {
    filename,
    storagePath,
    pageCount: totalPages,
    sizeBytes: pdfBuffer.length,
  };
}
