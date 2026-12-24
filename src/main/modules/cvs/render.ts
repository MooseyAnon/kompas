import JSZip from 'jszip';
import type { CvContent, CvEntry } from '../../../shared/contracts';
import { bulletsFor, type CvBudget } from './tailor';

/**
 * The one CV template: clean, single column, black on white, real text
 * (no images or tables), which screening software reads reliably. Drawn as
 * HTML for the PDF and as plain Word paragraphs for the .docx.
 */

const SECTION_TITLES: Record<CvEntry['kind'], string> = {
  work: 'Experience',
  project: 'Projects',
  other: 'Projects',
  education: 'Education',
};
const SECTION_ORDER: CvEntry['kind'][] = ['work', 'project', 'education'];

/**
 * Trims a CV to a budget: jobs and projects up to the budget's count
 * (education always stays), with the most recent job keeping the most
 * bullets and each older one fewer.
 */
export function fitBudget(cv: CvContent, budget: CvBudget): CvContent {
  const education = cv.entries.filter((entry) => entry.kind === 'education');
  const rest = cv.entries.filter((entry) => entry.kind !== 'education');
  const room = Math.max(1, budget.maxEntries);

  let workPosition = 0;
  const entries = [...rest.slice(0, room), ...education].map((entry) => {
    const limit = bulletsFor(budget, entry.kind, workPosition);
    if (entry.kind === 'work') workPosition += 1;
    return { ...entry, bullets: entry.bullets.slice(0, limit) };
  });

  return { ...cv, entries, skills: cv.skills.slice(0, budget.maxSkills) };
}

function groups(cv: CvContent): [string, CvEntry[]][] {
  return SECTION_ORDER.map((kind) => [
    SECTION_TITLES[kind],
    cv.entries.filter(
      (entry) =>
        entry.kind === kind || (kind === 'project' && entry.kind === 'other'),
    ),
  ]).filter(([, entries]) => (entries as CvEntry[]).length) as [
    string,
    CvEntry[],
  ][];
}

const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

/** A stored date ("2026-03" or "2026-03-01") as a CV prints it: "Mar 2026". */
export function printedDate(date: string): string {
  const parts = /^(\d{4})-(\d{2})(?:-\d{2})?$/.exec(date.trim());
  const month = parts ? MONTHS[Number(parts[2]) - 1] : undefined;
  return parts && month ? `${month} ${parts[1]}` : date;
}

const dates = (entry: CvEntry) =>
  [entry.start, entry.end ?? (entry.start ? 'Present' : null)]
    .filter((date): date is string => Boolean(date))
    .map(printedDate)
    .join(' – ');

const contactLine = (cv: CvContent) =>
  [cv.location, cv.email, cv.phone].filter(Boolean).join('  ·  ');

const escape = (text: string) =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

/** The CV as a print-ready HTML page (A4, no scripts, no remote content). */
export function cvHtml(cv: CvContent): string {
  const sections = groups(cv)
    .map(
      ([title, entries]) => `
<section>
  <h2>${escape(title)}</h2>
  ${entries
    .map(
      (entry) => `
  <div class="entry">
    <div class="line">
      <h3>${escape(entry.title)}${
        entry.organisation
          ? ` <span class="org">· ${escape(entry.organisation)}</span>`
          : ''
      }</h3>
      <span class="dates">${escape(dates(entry))}</span>
    </div>
    ${
      entry.bullets.length
        ? `<ul>${entry.bullets.map((b) => `<li>${escape(b)}</li>`).join('')}</ul>`
        : ''
    }
  </div>`,
    )
    .join('')}
</section>`,
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="en-GB"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${escape(cv.name)} CV</title>
<style>
  @page { size: A4; margin: 16mm 17mm; }
  * { box-sizing: border-box; }
  body { margin: 0; font: 10.5pt/1.38 Helvetica, Arial, sans-serif; color: #111; }
  header { margin-bottom: 10pt; }
  h1 { margin: 0; font-size: 21pt; letter-spacing: -0.3pt; }
  .headline { margin: 2pt 0 0; font-size: 11.5pt; color: #333; }
  .contact { margin: 4pt 0 0; font-size: 9.5pt; color: #444; }
  .summary { margin: 8pt 0 0; }
  h2 { margin: 12pt 0 5pt; padding-bottom: 2pt; border-bottom: 1px solid #999;
       font-size: 10pt; letter-spacing: 1.2pt; text-transform: uppercase; }
  .entry { margin-bottom: 7pt; break-inside: avoid; }
  .line { display: flex; justify-content: space-between; gap: 12pt; }
  h3 { margin: 0; font-size: 10.5pt; }
  .org { font-weight: normal; }
  .dates { flex: none; font-size: 9.5pt; color: #444; }
  ul { margin: 3pt 0 0; padding-left: 14pt; }
  li { margin: 1.5pt 0; }
  .skills { margin: 0; }
</style></head>
<body>
<header>
  <h1>${escape(cv.name)}</h1>
  ${cv.headline ? `<p class="headline">${escape(cv.headline)}</p>` : ''}
  ${contactLine(cv) ? `<p class="contact">${escape(contactLine(cv))}</p>` : ''}
  ${cv.summary ? `<p class="summary">${escape(cv.summary)}</p>` : ''}
</header>
${sections}
${
  cv.skills.length
    ? `<section><h2>Skills</h2><p class="skills">${escape(cv.skills.join(' · '))}</p></section>`
    : ''
}
</body></html>`;
}

// ---- Word (.docx) --------------------------------------------------------

const xml = (text: string) =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

type Run = { text: string; bold?: boolean; size?: number; colour?: string };

function paragraph(
  runs: Run[],
  options: { style?: string; spaceAfter?: number; tabRight?: boolean } = {},
): string {
  const props = [
    options.style ? `<w:pStyle w:val="${options.style}"/>` : '',
    options.tabRight
      ? '<w:tabs><w:tab w:val="right" w:pos="9978"/></w:tabs>'
      : '',
    `<w:spacing w:after="${options.spaceAfter ?? 40}"/>`,
  ].join('');
  const body = runs
    .map((run) => {
      const rPr = [
        run.bold ? '<w:b/>' : '',
        run.size ? `<w:sz w:val="${run.size * 2}"/>` : '',
        run.colour ? `<w:color w:val="${run.colour}"/>` : '',
      ].join('');
      const parts = run.text.split('\t');
      return parts
        .map(
          (part, index) =>
            `${index ? '<w:r><w:tab/></w:r>' : ''}<w:r>${
              rPr ? `<w:rPr>${rPr}</w:rPr>` : ''
            }<w:t xml:space="preserve">${xml(part)}</w:t></w:r>`,
        )
        .join('');
    })
    .join('');
  return `<w:p><w:pPr>${props}</w:pPr>${body}</w:p>`;
}

/** The CV as a Word document with the same structure as the PDF. */
export async function cvDocx(cv: CvContent): Promise<Buffer> {
  const body: string[] = [
    paragraph([{ text: cv.name, bold: true, size: 20 }], { spaceAfter: 20 }),
  ];
  if (cv.headline)
    body.push(paragraph([{ text: cv.headline, size: 11.5, colour: '333333' }]));
  if (contactLine(cv))
    body.push(
      paragraph([{ text: contactLine(cv), size: 9.5, colour: '444444' }]),
    );
  if (cv.summary)
    body.push(paragraph([{ text: cv.summary }], { spaceAfter: 120 }));

  for (const [title, entries] of groups(cv)) {
    body.push(
      paragraph([{ text: title.toUpperCase(), bold: true }], {
        style: 'Section',
        spaceAfter: 80,
      }),
    );
    for (const entry of entries) {
      body.push(
        paragraph(
          [
            { text: entry.title, bold: true },
            ...(entry.organisation
              ? [{ text: ` · ${entry.organisation}` }]
              : []),
            ...(dates(entry)
              ? [{ text: `\t${dates(entry)}`, size: 9.5, colour: '444444' }]
              : []),
          ],
          { tabRight: true, spaceAfter: 20 },
        ),
      );
      for (const bullet of entry.bullets)
        body.push(paragraph([{ text: bullet }], { style: 'ListBullet' }));
    }
  }
  if (cv.skills.length) {
    body.push(
      paragraph([{ text: 'SKILLS', bold: true }], {
        style: 'Section',
        spaceAfter: 80,
      }),
    );
    body.push(paragraph([{ text: cv.skills.join(' · ') }]));
  }

  return packageDocx(body.join(''));
}

/** Wraps Word body XML into a minimal .docx package. */
function packageDocx(bodyXml: string): Promise<Buffer> {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>
</Types>`,
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`,
  );
  zip.file(
    'word/_rels/document.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>
</Relationships>`,
  );
  zip.file(
    'word/styles.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/><w:sz w:val="21"/></w:rPr></w:rPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
<w:style w:type="paragraph" w:styleId="Section"><w:name w:val="CV Section"/><w:pPr><w:spacing w:before="200"/><w:pBdr><w:bottom w:val="single" w:sz="4" w:space="1" w:color="999999"/></w:pBdr></w:pPr><w:rPr><w:b/><w:spacing w:val="20"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="ListBullet"><w:name w:val="List Bullet"/><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr><w:ind w:left="284" w:hanging="200"/></w:pPr></w:style>
</w:styles>`,
  );
  zip.file(
    'word/numbering.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/></w:lvl></w:abstractNum>
<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
</w:numbering>`,
  );
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:body>${bodyXml}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="907" w:right="964" w:bottom="907" w:left="964" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr></w:body>
</w:document>`,
  );
  return zip.generateAsync({ type: 'nodebuffer' });
}

/** Pages in a PDF (counts its page objects). */
export function pdfPages(pdf: Buffer): number {
  return (pdf.toString('latin1').match(/\/Type\s*\/Page(?!s)/g) ?? []).length;
}
