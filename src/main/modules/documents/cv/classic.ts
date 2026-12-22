import type {
  CvContent,
  CvEntry,
  CvSnapshot,
} from '../../../../shared/contracts/cv';

const STYLE = `
  @page { size: A4; margin: 16mm 18mm; }
  html { background: white; color: #19212b; }
  body {
    margin: 0;
    font: 10.5pt/1.4 Arial, Helvetica, sans-serif;
    overflow-wrap: anywhere;
  }
  @media screen {
    main { max-width: 174mm; padding: 16mm 18mm; margin: auto; }
  }
  h1, h2, h3, .dates { break-after: avoid-page; }
  h1 { font-size: 23pt; line-height: 1.15; margin: 0 0 5pt; }
  h2 {
    font-size: 13pt;
    line-height: 1.3;
    margin: 12pt 0 5pt;
    padding-bottom: 2pt;
    border-bottom: 0.6pt solid #8793a2;
  }
  h3 { font-size: 11pt; line-height: 1.4; margin: 0; }
  article + article { margin-top: 7pt; }
  .contacts, .dates { color: #374151; }
  .summary, li { white-space: pre-line; }
  p, li { orphans: 2; widows: 2; }
  p { margin: 0; }
  ul { padding-left: 16pt; margin: 2pt 0 0; }
  li + li { margin-top: 2pt; }
`;

// No links, external assets or executable markup, even in an unsandboxed consumer.
const CSP =
  "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";

export function renderClassicCv(snapshot: CvSnapshot): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeText(snapshot.displayName)}</title>
<style>${STYLE}</style>
</head>
<body><main>${renderContent(snapshot.content)}</main></body>
</html>`;
}

function renderContent(content: CvContent): string {
  const { personal, summary, experience, skills, education, projects } =
    content;
  const contacts = [
    personal?.location,
    personal?.email,
    personal?.phone,
    personal?.website,
  ].filter((value): value is string => !!value);
  const header =
    personal?.name || contacts.length
      ? `<header>${personal?.name ? `<h1>${escapeText(personal.name)}</h1>` : ''}` +
        `${contacts.length ? `<p class="contacts">${joinText(contacts, ' · ')}</p>` : ''}</header>`
      : '';

  return [
    header,
    summary
      ? section('Summary', `<p class="summary">${escapeText(summary)}</p>`)
      : '',
    entrySection('Experience', experience),
    skills?.length ? section('Skills', `<p>${joinText(skills, ', ')}</p>`) : '',
    entrySection('Education', education),
    entrySection('Projects', projects),
  ].join('\n');
}

function entrySection(title: string, entries?: CvEntry[]): string {
  if (!entries?.length) return '';

  return section(title, entries.map(renderEntry).join('\n'));
}

function renderEntry(entry: CvEntry): string {
  const { title, organisation, startDate, endDate, bullets } = entry;
  const heading = organisation
    ? joinText([title, organisation], ' · ')
    : escapeText(title);
  const dates =
    startDate && endDate ? `${startDate} – ${endDate}` : (startDate ?? endDate);
  const dateLine = dates ? `<p class="dates">${escapeText(dates)}</p>` : '';
  const list = bullets?.length
    ? `<ul>${bullets.map((bullet): string => `<li>${escapeText(bullet)}</li>`).join('')}</ul>`
    : '';

  return `<article><h3>${heading}</h3>${dateLine}${list}</article>`;
}

function section(heading: string, body: string): string {
  return `<section><h2>${heading}</h2>${body}</section>`;
}

function joinText(values: string[], separator: string): string {
  return values.map(escapeText).join(separator);
}

function escapeText(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
