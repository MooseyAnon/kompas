/**
 * Places offered as you type a location: ways of working, cities, countries.
 * Each list is kept in A–Z order.
 */
export type Place = { name: string; kind: string };

const WAYS: Place[] = [
  { name: 'Hybrid', kind: 'Some days in the office' },
  { name: 'Remote', kind: 'Work from anywhere' },
];

const UK_CITIES = [
  'Aberdeen',
  'Bath',
  'Belfast',
  'Birmingham',
  'Brighton',
  'Bristol',
  'Cambridge',
  'Cardiff',
  'Coventry',
  'Dundee',
  'Edinburgh',
  'Exeter',
  'Glasgow',
  'Guildford',
  'Leeds',
  'Leicester',
  'Liverpool',
  'London',
  'Manchester',
  'Milton Keynes',
  'Newcastle',
  'Norwich',
  'Nottingham',
  'Oxford',
  'Plymouth',
  'Reading',
  'Sheffield',
  'Southampton',
  'Swansea',
  'York',
];

const WORLD_CITIES: [string, string][] = [
  ['Amsterdam', 'Netherlands'],
  ['Auckland', 'New Zealand'],
  ['Austin', 'United States'],
  ['Bangalore', 'India'],
  ['Barcelona', 'Spain'],
  ['Beijing', 'China'],
  ['Berlin', 'Germany'],
  ['Boston', 'United States'],
  ['Brussels', 'Belgium'],
  ['Cape Town', 'South Africa'],
  ['Chicago', 'United States'],
  ['Copenhagen', 'Denmark'],
  ['Dubai', 'United Arab Emirates'],
  ['Dublin', 'Ireland'],
  ['Geneva', 'Switzerland'],
  ['Helsinki', 'Finland'],
  ['Hong Kong', 'Hong Kong'],
  ['Lisbon', 'Portugal'],
  ['Los Angeles', 'United States'],
  ['Madrid', 'Spain'],
  ['Melbourne', 'Australia'],
  ['Mexico City', 'Mexico'],
  ['Milan', 'Italy'],
  ['Montreal', 'Canada'],
  ['Mumbai', 'India'],
  ['Munich', 'Germany'],
  ['New York', 'United States'],
  ['Oslo', 'Norway'],
  ['Paris', 'France'],
  ['Prague', 'Czechia'],
  ['Rome', 'Italy'],
  ['Rotterdam', 'Netherlands'],
  ['San Francisco', 'United States'],
  ['São Paulo', 'Brazil'],
  ['Seattle', 'United States'],
  ['Seoul', 'South Korea'],
  ['Shanghai', 'China'],
  ['Shenzhen', 'China'],
  ['Singapore', 'Singapore'],
  ['Stockholm', 'Sweden'],
  ['Sydney', 'Australia'],
  ['Taipei', 'Taiwan'],
  ['Tallinn', 'Estonia'],
  ['Tokyo', 'Japan'],
  ['Toronto', 'Canada'],
  ['Vancouver', 'Canada'],
  ['Vienna', 'Austria'],
  ['Warsaw', 'Poland'],
  ['Zurich', 'Switzerland'],
];

const COUNTRIES = [
  'Australia',
  'Austria',
  'Belgium',
  'Brazil',
  'Canada',
  'China',
  'Denmark',
  'England',
  'Finland',
  'France',
  'Germany',
  'Hong Kong',
  'India',
  'Ireland',
  'Italy',
  'Japan',
  'Mexico',
  'Netherlands',
  'New Zealand',
  'Northern Ireland',
  'Norway',
  'Poland',
  'Portugal',
  'Scotland',
  'Singapore',
  'South Africa',
  'South Korea',
  'Spain',
  'Sweden',
  'Switzerland',
  'Taiwan',
  'United Arab Emirates',
  'United Kingdom',
  'United States',
  'Wales',
];

export const PLACES: Place[] = [
  ...WAYS,
  ...UK_CITIES.map((name) => ({ name, kind: 'City · United Kingdom' })),
  ...WORLD_CITIES.map(([name, country]) => ({
    name,
    kind: `City · ${country}`,
  })),
  ...COUNTRIES.map((name) => ({ name, kind: 'Country' })),
];

/** Places matching what's typed: names starting with it first. */
export function matchPlaces(query: string, limit = 6): Place[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];

  const starts = PLACES.filter((place) =>
    place.name.toLowerCase().startsWith(q),
  );
  const contains = PLACES.filter(
    (place) =>
      !place.name.toLowerCase().startsWith(q) &&
      (place.name.toLowerCase().includes(q) ||
        place.kind.toLowerCase().includes(q)),
  );
  return [...starts, ...contains].slice(0, limit);
}
