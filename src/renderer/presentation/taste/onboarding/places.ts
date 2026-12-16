/** Places offered as you type a location: ways of working, cities, countries. */
export type Place = { name: string; kind: string };

const WAYS: Place[] = [
  { name: 'Remote', kind: 'Work from anywhere' },
  { name: 'Hybrid', kind: 'Some days in the office' },
];

const UK_CITIES = [
  'London',
  'Manchester',
  'Birmingham',
  'Leeds',
  'Bristol',
  'Edinburgh',
  'Glasgow',
  'Liverpool',
  'Newcastle',
  'Sheffield',
  'Nottingham',
  'Leicester',
  'Cardiff',
  'Belfast',
  'Brighton',
  'Cambridge',
  'Oxford',
  'Reading',
  'Milton Keynes',
  'Southampton',
  'Bath',
  'York',
  'Coventry',
  'Aberdeen',
  'Dundee',
  'Exeter',
  'Norwich',
  'Plymouth',
  'Swansea',
  'Guildford',
];

const WORLD_CITIES: [string, string][] = [
  ['Dublin', 'Ireland'],
  ['Paris', 'France'],
  ['Berlin', 'Germany'],
  ['Munich', 'Germany'],
  ['Amsterdam', 'Netherlands'],
  ['Rotterdam', 'Netherlands'],
  ['Brussels', 'Belgium'],
  ['Lisbon', 'Portugal'],
  ['Madrid', 'Spain'],
  ['Barcelona', 'Spain'],
  ['Milan', 'Italy'],
  ['Rome', 'Italy'],
  ['Zurich', 'Switzerland'],
  ['Geneva', 'Switzerland'],
  ['Vienna', 'Austria'],
  ['Copenhagen', 'Denmark'],
  ['Stockholm', 'Sweden'],
  ['Oslo', 'Norway'],
  ['Helsinki', 'Finland'],
  ['Warsaw', 'Poland'],
  ['Prague', 'Czechia'],
  ['Tallinn', 'Estonia'],
  ['New York', 'United States'],
  ['San Francisco', 'United States'],
  ['Los Angeles', 'United States'],
  ['Seattle', 'United States'],
  ['Austin', 'United States'],
  ['Boston', 'United States'],
  ['Chicago', 'United States'],
  ['Toronto', 'Canada'],
  ['Vancouver', 'Canada'],
  ['Montreal', 'Canada'],
  ['Singapore', 'Singapore'],
  ['Hong Kong', 'Hong Kong'],
  ['Tokyo', 'Japan'],
  ['Seoul', 'South Korea'],
  ['Shanghai', 'China'],
  ['Beijing', 'China'],
  ['Shenzhen', 'China'],
  ['Taipei', 'Taiwan'],
  ['Sydney', 'Australia'],
  ['Melbourne', 'Australia'],
  ['Auckland', 'New Zealand'],
  ['Dubai', 'United Arab Emirates'],
  ['Bangalore', 'India'],
  ['Mumbai', 'India'],
  ['Cape Town', 'South Africa'],
  ['São Paulo', 'Brazil'],
  ['Mexico City', 'Mexico'],
];

const COUNTRIES = [
  'United Kingdom',
  'England',
  'Scotland',
  'Wales',
  'Northern Ireland',
  'Ireland',
  'France',
  'Germany',
  'Netherlands',
  'Belgium',
  'Spain',
  'Portugal',
  'Italy',
  'Switzerland',
  'Austria',
  'Denmark',
  'Sweden',
  'Norway',
  'Finland',
  'Poland',
  'United States',
  'Canada',
  'Singapore',
  'Hong Kong',
  'Japan',
  'South Korea',
  'China',
  'Taiwan',
  'Australia',
  'New Zealand',
  'United Arab Emirates',
  'India',
  'South Africa',
  'Brazil',
  'Mexico',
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
