type LocationEvidence = {
  match: boolean | null;
  score: number;
};

type Location = {
  country: string | null;
  components: string[];
};

const COUNTRY_ALIASES: Record<string, string[]> = {
  gb: ['uk', 'gb', 'gbr', 'united kingdom', 'great britain'],
  us: ['us', 'usa', 'united states', 'united states of america'],
  ca: ['ca', 'can', 'canada'],
  ie: ['ie', 'irl', 'ireland', 'republic of ireland'],
  fr: ['fr', 'fra', 'france'],
  de: ['de', 'deu', 'germany', 'deutschland'],
  nl: ['nl', 'nld', 'netherlands', 'the netherlands'],
  be: ['be', 'bel', 'belgium'],
  lu: ['lu', 'lux', 'luxembourg'],
  ch: ['ch', 'che', 'switzerland'],
  at: ['at', 'aut', 'austria'],
  mc: ['mc', 'mco', 'monaco'],
  li: ['li', 'lie', 'liechtenstein'],
  cn: ['cn', 'chn', 'china', 'prc', 'people s republic of china'],
  in: ['in', 'ind', 'india'],
  au: ['au', 'aus', 'australia'],
  jp: ['jp', 'jpn', 'japan'],
  tw: ['tw', 'twn', 'taiwan'],
  kr: ['kr', 'kor', 'south korea', 'republic of korea'],
};

const COUNTRIES = Object.entries(COUNTRY_ALIASES)
  .flatMap(([country, aliases]) => aliases.map((alias) => ({ country, alias })))
  .sort((left, right) => right.alias.length - left.alias.length);

const PARTIAL_LOCATION_SCORE = 0.5;
const UNKNOWN_LOCATIONS = new Set([
  'remote',
  'hybrid',
  'worldwide',
  'anywhere',
  'global',
  'multiple locations',
  'various locations',
  'not specified',
  'unknown',
  'tbd',
]);

const LOCATION_LABEL = /^\s*(?:job |work )?locations?\s*:\s*(.+)$/i;
const LOCATION_HEADING = /^\s*(?:job |work )?locations?\s*:?\s*$/i;
const LOCATION_PHRASES = [
  /\b(?:based|located)\s+in\s+(.+)/i,
  /\b(?:is hiring|seeks|is looking for)\b[^.!?\n]*?\s+in\s+(.+)/i,
  /^\s*(?:an?|the)\s+[^.!?\n]*?\s+in\s+(.+)/i,
];

function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/\b(?:[a-z]\.)+[a-z]\b\.?/g, (value) => value.replaceAll('.', ''))
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function cleanComponent(text: string): string {
  if (UNKNOWN_LOCATIONS.has(normalize(text))) return '';

  return normalize(text)
    .replace(/^(?:hybrid work|hybrid|remote|on site)(?: in)?\b\s*/, '')
    .replace(/^(?:greater|city of)\s+/, '')
    .replace(/\s+(?:metropolitan area|metro area|area)$/, '')
    .trim();
}

function parseLocation(text: string): Location {
  let country: string | null = null;
  const components: string[] = [];
  const parts = text.split(/[,()]/).map(cleanComponent).filter(Boolean);

  for (const [index, part] of parts.entries()) {
    let component = part;

    const found = COUNTRIES.find(
      ({ alias }) =>
        // Short codes in the middle of an address may be regions (CA, IN).
        (alias.length > 3 || index === parts.length - 1) &&
        (component === alias || component.endsWith(` ${alias}`)),
    );

    if (found) {
      country = found.country;
      component = component.slice(0, -found.alias.length).trim();
    }

    if (component) components.push(component);
  }

  return { country, components };
}

function alternatives(text: string): Location[] {
  // Commas describe an address; only explicit list separators create alternatives.
  return text
    .split(/\s*(?:;|\||\/|\n|\s+or\s+|\s+and\s+|\s+&\s+)\s*/i)
    .map(parseLocation)
    .filter((location) => location.country || location.components.length);
}

function compareLocations(expected: Location, advertised: Location): number {
  if (
    expected.country &&
    advertised.country &&
    expected.country !== advertised.country
  ) {
    return 0;
  }

  const expectedLocality = expected.components[0];
  const advertisedLocality = advertised.components[0];

  if (expectedLocality && advertisedLocality) {
    // A shared country or region cannot compensate for distinct localities.
    if (expectedLocality !== advertisedLocality) return 0;

    const expectedRegions = expected.components.slice(1);
    const advertisedRegions = advertised.components.slice(1);
    const regionsConflict =
      expectedRegions.length > 0 &&
      advertisedRegions.length > 0 &&
      !expectedRegions.some((region) => advertisedRegions.includes(region));

    return regionsConflict ? 0 : 1;
  }

  const sharedCountry =
    expected.country && expected.country === advertised.country;

  if (!sharedCountry) return 0;

  return expectedLocality || advertisedLocality ? PARTIAL_LOCATION_SCORE : 1;
}

function sentencePrefix(text: string): string {
  const withoutPlaceAbbreviations = text.replace(/\b(St|Mt|Ft)\./gi, '$1');

  return withoutPlaceAbbreviations
    .split(/\.[ \t]+(?=[A-Z][a-z])|[!?]/)[0]
    .trim();
}

/** Extract only explicit advertised locations, never arbitrary city mentions. */
export function advertisedLocations(text: string): string[] {
  const labelled: string[] = [];
  const phrases: string[] = [];
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  for (const [index, line] of lines.entries()) {
    const label = LOCATION_LABEL.exec(line);
    if (label) labelled.push(sentencePrefix(label[1]));

    if (LOCATION_HEADING.test(line) && lines[index + 1]) {
      labelled.push(sentencePrefix(lines[index + 1]));
    }

    for (const pattern of LOCATION_PHRASES) {
      const phrase = pattern.exec(line);

      if (phrase) {
        phrases.push(sentencePrefix(phrase[1]));
        break;
      }
    }
  }

  // Dedicated fields take precedence over prose, which can mention other offices.
  return labelled.length ? labelled : phrases;
}

/**
 * No gazetteer or fuzzy city matching: country aliases and exact locality
 * components are the only positive evidence. Null means insufficient evidence.
 */
export function matchLocation(
  candidate: string | null | undefined,
  advertised: string[],
): LocationEvidence {
  const expected = alternatives(candidate ?? '');
  const found = advertised.flatMap(alternatives);

  if (!expected.length || !found.length) return { match: null, score: 0 };

  let score = 0;

  for (const location of expected) {
    for (const other of found) {
      score = Math.max(score, compareLocations(location, other));
    }
  }

  // Different levels of detail without a shared country cannot establish a
  // contradiction (for example, London versus a country-only UK listing).
  const comparable = expected.every((location) =>
    found.every(
      (other) =>
        (location.country && other.country) ||
        (location.components.length > 0 && other.components.length > 0),
    ),
  );

  if (score > 0) return { match: true, score };
  if (comparable) return { match: false, score: 0 };

  return { match: null, score: 0 };
}
