import { PDFDocument, StandardFonts, degrees } from 'pdf-lib';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import {
  DocxExtractionAdapter,
  PdfExtractionAdapter,
} from '../src/main/modules/documents/extraction';

interface PositionedText {
  text: string;
  x: number;
  top: number;
  size?: number;
  page?: number;
}

async function pdf(
  items: PositionedText[],
  pageCount = 1,
  rotation = 0,
): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  const pages = Array.from({ length: pageCount }, () => {
    const page = document.addPage([600, 800]);
    page.setRotation(degrees(rotation));
    return page;
  });

  for (const item of items) {
    pages[item.page ?? 0].drawText(item.text, {
      x: item.x,
      y: 800 - item.top,
      size: item.size ?? 11,
      font,
    });
  }

  return document.save();
}

async function docx(paragraphs: string[]): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
      '</Types>',
  );
  zip.file(
    '_rels/.rels',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
      '</Relationships>',
  );
  const escape = (text: string) =>
    text
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;');
  const body = paragraphs
    .map((text) => `<w:p><w:r><w:t>${escape(text)}</w:t></w:r></w:p>`)
    .join('');
  zip.file(
    'word/document.xml',
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
      `<w:body>${body}</w:body></w:document>`,
  );
  return zip.generateAsync({ type: 'uint8array' });
}

describe('PDF spatial reading order', () => {
  it('keeps late-drawn titles, dates and responsibilities in DOCX-like order', async () => {
    const firstBullet =
      '• Designed and tested a prototype assembly with sensors ' +
      'to evaluate component';
    const continuation = 'geometry, stability and movement.';
    const expected = [
      'EXPERIENCE',
      'Systems Engineer Intern',
      'Example Laboratory',
      'Apr - Aug 2019',
      `${firstBullet} ${continuation}`,
      '• Reported findings to the engineering team.',
    ];
    const bytes = await pdf([
      { text: 'Apr - Aug 2019', x: 40, top: 130 },
      { text: firstBullet, x: 40, top: 155 },
      { text: continuation, x: 51, top: 169 },
      { text: expected[5], x: 40, top: 189 },
      { text: 'EXPERIENCE', x: 40, top: 60, size: 16 },
      { text: 'Systems Engineer Intern', x: 40, top: 90, size: 14 },
      { text: 'Example Laboratory', x: 40, top: 110 },
    ]);

    const extracted = await new PdfExtractionAdapter().extract(bytes);
    const word = await new DocxExtractionAdapter().extract(
      await docx(expected),
    );

    expect(extracted.blocks.map((block) => block.text)).toEqual(
      word.blocks.map((block) => block.text),
    );
    expect(extracted.blocks[0].kind).toBe('heading');
    expect(extracted.blocks[4].kind).toBe('paragraph');
    expect(extracted.blocks.every((block) => block.page === 1)).toBe(true);
    expect(extracted.warnings).toEqual([]);
    expect(extracted.adapterVersion).toBe('2');
    expect(word.adapterVersion).toBe('1');
  });

  it.each([0, 5])(
    'reads columns independently with a %s-point baseline offset',
    async (offset) => {
      const bytes = await pdf([
        { text: 'EXPERIENCE', x: 300, top: 100 + offset, size: 14 },
        { text: 'Systems Engineer', x: 300, top: 125 + offset },
        { text: 'Example Laboratory', x: 300, top: 145 + offset },
        { text: '2018 - 2020', x: 300, top: 165 + offset },
        { text: 'Built a prototype.', x: 300, top: 185 + offset },
        { text: 'CONTACT', x: 40, top: 100, size: 14 },
        { text: 'person@example.test', x: 40, top: 125 },
        { text: 'Example City', x: 40, top: 145 },
        { text: 'LANGUAGES', x: 40, top: 165, size: 14 },
        { text: 'English', x: 40, top: 185 },
        { text: 'Research Institute', x: 300, top: 280 },
        { text: 'BSc Engineering', x: 300, top: 300 },
        { text: 'Other achievements', x: 40, top: 280 },
        { text: 'Community award', x: 40, top: 300 },
        {
          text: 'CANDIDATE PROFILE AND PROFESSIONAL EXPERIENCE',
          x: 40,
          top: 50,
          size: 18,
        },
        {
          text: 'EDUCATION AND PROFESSIONAL DEVELOPMENT',
          x: 40,
          top: 240,
          size: 18,
        },
      ]);
      const extracted = await new PdfExtractionAdapter().extract(bytes);

      expect(extracted.blocks.map((block) => block.text)).toEqual([
        'CANDIDATE PROFILE AND PROFESSIONAL EXPERIENCE',
        'CONTACT',
        'person@example.test',
        'Example City',
        'LANGUAGES',
        'English',
        'EXPERIENCE',
        'Systems Engineer',
        'Example Laboratory',
        '2018 - 2020',
        'Built a prototype.',
        'EDUCATION AND PROFESSIONAL DEVELOPMENT',
        'Other achievements',
        'Community award',
        'Research Institute',
        'BSc Engineering',
      ]);
      expect(extracted.warnings).toEqual([]);
    },
  );

  it('keeps right-aligned date labels with their individual title rows', async () => {
    const bytes = await pdf([
      { text: 'Jan 2018 - Feb 2020', x: 440, top: 80 },
      { text: 'Mar 2020 - Present', x: 440, top: 140 },
      { text: 'Systems Engineer', x: 40, top: 80 },
      { text: 'Built instruments.', x: 40, top: 100 },
      { text: 'Senior Engineer', x: 40, top: 140 },
      { text: 'Led the engineering team.', x: 40, top: 160 },
    ]);
    const extracted = await new PdfExtractionAdapter().extract(bytes);

    expect(extracted.blocks.map((block) => block.text)).toEqual([
      'Systems Engineer Jan 2018 - Feb 2020',
      'Built instruments.',
      'Senior Engineer Mar 2020 - Present',
      'Led the engineering team.',
    ]);
  });

  it('joins fragments of a word and attaches a raised degree symbol', async () => {
    // Helvetica's "Sen" advance at 11 points, matching the fixture font.
    const prefixWidth = 19.569;
    const bytes = await pdf([
      { text: 'sor', x: 40 + prefixWidth, top: 80 },
      { text: 'Sen', x: 40, top: 80 },
      { text: '30', x: 40, top: 110 },
      { text: '°', x: 52.3, top: 105, size: 6 },
      { text: 'C threshold', x: 55, top: 110 },
    ]);
    const extracted = await new PdfExtractionAdapter().extract(bytes);

    expect(extracted.blocks.map((block) => block.text)).toEqual([
      'Sensor',
      '30°C threshold',
    ]);
    expect(extracted.warnings).toEqual([]);
  });

  it.each([
    { size: 24, gap: 6, subtitleX: 40, top: 80 },
    { size: 36, gap: 10, subtitleX: 70, top: 80 },
    { size: 24, gap: -6, subtitleX: 40, top: 300 },
    { size: 36, gap: -10, subtitleX: 70, top: 300 },
  ])(
    'separates overlapping headings and subtitles (%j)',
    async ({ size, gap, subtitleX, top }) => {
      const bytes = await pdf([
        { text: ' smaller subtitle', x: subtitleX, top: top + gap },
        { text: 'Morgan', x: 180, top, size },
        { text: 'Alex', x: 40, top, size },
        { text: 'Ordinary body text.', x: 40, top: top + 50 },
      ]);
      const extracted = await new PdfExtractionAdapter().extract(bytes);
      const heading = 'Alex Morgan';
      const subtitle = 'smaller subtitle';

      expect(extracted.blocks.map((block) => block.text)).toEqual([
        ...(gap > 0 ? [heading, subtitle] : [subtitle, heading]),
        'Ordinary body text.',
      ]);
    },
  );

  it('keeps compact inline annotations and same-baseline mixed sizes', async () => {
    const bytes = await pdf([
      { text: 'H', x: 40, top: 80, size: 16 },
      { text: '2', x: 51.55, top: 85, size: 9 },
      { text: 'O', x: 56.55, top: 80, size: 16 },
      { text: 'Area', x: 40, top: 120, size: 16 },
      { text: '2', x: 73.8, top: 113, size: 9 },
      { text: 'Heading', x: 40, top: 160, size: 24 },
      { text: 'inline label', x: 160, top: 160, size: 11 },
    ]);
    const extracted = await new PdfExtractionAdapter().extract(bytes);

    expect(extracted.blocks.map((block) => block.text)).toEqual([
      'H2O',
      'Area2',
      'Heading inline label',
    ]);
  });

  it.each([0, 90, 180, 270])(
    'keeps a short subtitle separate at rotation %s',
    async (rotation) => {
      const bytes = await pdf(
        [
          { text: 'CV', x: 40, top: 86 },
          { text: 'Alex Morgan', x: 40, top: 80, size: 24 },
        ],
        1,
        rotation,
      );
      const extracted = await new PdfExtractionAdapter().extract(bytes);

      expect(extracted.blocks.map((block) => block.text)).toEqual([
        'Alex Morgan',
        'CV',
      ]);
      expect(extracted.warnings).toEqual([]);
    },
  );

  it('joins wrapped prose inside a narrow column without merging its sidebar', async () => {
    const firstLine = 'Developed a small sensor system';
    const bytes = await pdf([
      { text: 'CONTACT', x: 40, top: 80, size: 14 },
      { text: 'person@example.test', x: 40, top: 104 },
      { text: 'Example City', x: 40, top: 118 },
      { text: 'EXPERIENCE', x: 300, top: 80, size: 14 },
      { text: firstLine, x: 300, top: 104 },
      { text: 'for laboratory testing.', x: 300, top: 118 },
    ]);
    const extracted = await new PdfExtractionAdapter().extract(bytes);

    expect(extracted.blocks.map((block) => block.text)).toEqual([
      'CONTACT',
      'person@example.test',
      'Example City',
      'EXPERIENCE',
      `${firstLine} for laboratory testing.`,
    ]);
  });

  it.each([0, 90, 180, 270])(
    'preserves page order and references at rotation %s',
    async (rotation) => {
      const bytes = await pdf(
        [
          { text: 'Page one body', x: 40, top: 100 },
          { text: 'Page one title', x: 40, top: 60 },
          { text: 'Page two body', x: 40, top: 100, page: 1 },
          { text: 'Page two title', x: 40, top: 60, page: 1 },
        ],
        2,
        rotation,
      );
      const extracted = await new PdfExtractionAdapter().extract(bytes);

      expect(
        extracted.blocks.map(({ text, page }) => ({ text, page })),
      ).toEqual([
        { text: 'Page one title', page: 1 },
        { text: 'Page one body', page: 1 },
        { text: 'Page two title', page: 2 },
        { text: 'Page two body', page: 2 },
      ]);
      expect(extracted.pageCount).toBe(2);
    },
  );

  it('does not merge separate bullet items or paragraphs across pages', async () => {
    const long =
      '• Analysed prototype behaviour across several operating ' +
      'conditions and documented results';
    const bytes = await pdf(
      [
        { text: long, x: 40, top: 90 },
        { text: '• Presented recommendations.', x: 40, top: 104 },
        { text: 'Continuation on a new page.', x: 40, top: 90, page: 1 },
      ],
      2,
    );
    const extracted = await new PdfExtractionAdapter().extract(bytes);

    expect(extracted.blocks.map((block) => block.text)).toEqual([
      long,
      '• Presented recommendations.',
      'Continuation on a new page.',
    ]);
  });

  it('retains an uncertainty warning for genuinely overlapping text', async () => {
    const bytes = await pdf([
      { text: 'First overlapping label', x: 40, top: 80 },
      { text: 'Second overlapping label', x: 40, top: 80 },
    ]);
    const extracted = await new PdfExtractionAdapter().extract(bytes);

    expect(extracted.text).toContain('First overlapping label');
    expect(extracted.text).toContain('Second overlapping label');
    expect(extracted.warnings).toContain('reading_order_uncertain');
  });

  it('retains page limits and cancellation errors', async () => {
    await expect(
      new PdfExtractionAdapter().extract(await pdf([], 61)),
    ).rejects.toMatchObject({ code: 'RESOURCE_LIMIT' });

    const controller = new AbortController();
    controller.abort();
    await expect(
      new PdfExtractionAdapter().extract(await pdf([]), controller.signal),
    ).rejects.toMatchObject({ code: 'CANCELLED' });
  });

  it('bounds reconstructed output and reports truncation', async () => {
    const items = Array.from({ length: 3_060 }, (_, index) => ({
      text: `Entry ${index + 1}`,
      x: 40,
      top: 40 + (index % 60) * 12,
      page: Math.floor(index / 60),
      size: 10,
    }));
    const extracted = await new PdfExtractionAdapter().extract(
      await pdf(items, 51),
    );

    expect(extracted.blocks).toHaveLength(3_000);
    expect(extracted.quality).toBe('partial');
    expect(extracted.warnings).toContain('truncated');
    expect(extracted.blocks[2_999]).toMatchObject({
      text: 'Entry 3000',
      page: 50,
    });
  });
});
