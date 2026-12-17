import { ZipArchive } from 'archiver';
import { PassThrough } from 'stream';

export interface DocxSectionSpec {
  heading: string;
  paragraphs: string[];
  checklist?: string[];
}

export interface DocxBuildInput {
  title: string;
  subtitle: string;
  categoryLabel: string;
  author?: string;
  sections: DocxSectionSpec[];
}

function escapeXml(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildParagraphXml(text: string, style?: 'Title' | 'Subtitle' | 'Heading1' | 'Normal'): string {
  const safe = escapeXml(text);
  const pPr = style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : '';
  return `<w:p>${pPr}<w:r><w:t xml:space="preserve">${safe}</w:t></w:r></w:p>`;
}

/**
 * Produces a standards-compliant OOXML (.docx) ZIP package in memory containing
 * valid Content Types, Relationships, Styles, Core Metadata, and structured Document XML.
 */
export async function buildValidDocxBuffer(input: DocxBuildInput): Promise<Buffer> {
  const paragraphs: string[] = [
    buildParagraphXml('SKILLVAULT WORKBOOK & TEMPLATE EDITION', 'Subtitle'),
    buildParagraphXml(input.title, 'Title'),
    buildParagraphXml(input.subtitle, 'Subtitle'),
    buildParagraphXml(`Category: ${input.categoryLabel}  |  Published by ${input.author || 'SkillVault Editorial'}`, 'Normal'),
  ];

  for (const sec of input.sections) {
    paragraphs.push(buildParagraphXml(sec.heading, 'Heading1'));
    for (const para of sec.paragraphs) {
      paragraphs.push(buildParagraphXml(para, 'Normal'));
    }
    if (sec.checklist && sec.checklist.length > 0) {
      for (const item of sec.checklist) {
        paragraphs.push(buildParagraphXml(`[ ] ${item}`, 'Normal'));
      }
    }
  }

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${paragraphs.join('\n    ')}
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/>
    </w:sectPr>
  </w:body>
</w:document>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
    <w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr>
    <w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="22"/><w:color w:val="1E293B"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Title">
    <w:name w:val="Title"/>
    <w:pPr><w:spacing w:before="80" w:after="120"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="40"/><w:color w:val="111B2E"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Subtitle">
    <w:name w:val="Subtitle"/>
    <w:pPr><w:spacing w:after="160"/></w:pPr>
    <w:rPr><w:sz w:val="24"/><w:color w:val="0D7A5F"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading1">
    <w:name w:val="Heading 1"/>
    <w:pPr><w:spacing w:before="240" w:after="80"/><w:keepNext/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="28"/><w:color w:val="085340"/></w:rPr>
  </w:style>
</w:styles>`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
</Relationships>`;

  const docRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const coreXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties"
  xmlns:dc="http://purl.org/dc/elements/1.1/"
  xmlns:dcterms="http://purl.org/dc/terms/"
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <dc:title>${escapeXml(input.title)}</dc:title>
  <dc:creator>${escapeXml(input.author || 'SkillVault Editorial')}</dc:creator>
  <dc:subject>${escapeXml(input.categoryLabel)}</dc:subject>
  <dc:description>${escapeXml(input.subtitle)}</dc:description>
</cp:coreProperties>`;

  return new Promise<Buffer>((resolve, reject) => {
    const archive = new ZipArchive({ zlib: { level: 6 } });
    const stream = new PassThrough();
    const chunks: Buffer[] = [];

    stream.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('error', reject);
    archive.on('error', reject);

    archive.pipe(stream);
    archive.append(contentTypesXml, { name: '[Content_Types].xml' });
    archive.append(rootRelsXml, { name: '_rels/.rels' });
    archive.append(docRelsXml, { name: 'word/_rels/document.xml.rels' });
    archive.append(documentXml, { name: 'word/document.xml' });
    archive.append(stylesXml, { name: 'word/styles.xml' });
    archive.append(coreXml, { name: 'docProps/core.xml' });
    void archive.finalize();
  });
}
