/** Made-up roles and companies for the intros' cards: nothing real. */
export type IntroRole = {
  title: string;
  company: string;
  where: string;
  kind: string;
  match: number;
  tone: 'lilac' | 'pink' | 'blue' | 'green' | 'yellow';
};

export const INTRO_ROLES: IntroRole[] = [
  {
    title: 'Product Designer',
    company: 'Pebble',
    where: 'London',
    kind: 'Grad',
    match: 92,
    tone: 'lilac',
  },
  {
    title: 'UX Researcher',
    company: 'Lumen',
    where: 'Remote',
    kind: 'Full-time',
    match: 88,
    tone: 'blue',
  },
  {
    title: 'Frontend Engineer',
    company: 'Orbit',
    where: 'Leeds',
    kind: 'Junior',
    match: 81,
    tone: 'green',
  },
  {
    title: 'Data Analyst',
    company: 'Juniper',
    where: 'Bristol',
    kind: 'Grad',
    match: 76,
    tone: 'yellow',
  },
  {
    title: 'Marketing Intern',
    company: 'Fern',
    where: 'Brighton',
    kind: 'Summer',
    match: 85,
    tone: 'pink',
  },
  {
    title: 'Junior PM',
    company: 'Tandem',
    where: 'London',
    kind: 'Full-time',
    match: 79,
    tone: 'blue',
  },
  {
    title: 'Content Designer',
    company: 'Quill',
    where: 'Hybrid',
    kind: 'Contract',
    match: 83,
    tone: 'lilac',
  },
  {
    title: 'Motion Designer',
    company: 'Kite',
    where: 'Manchester',
    kind: 'Junior',
    match: 90,
    tone: 'pink',
  },
  {
    title: 'Ops Associate',
    company: 'Nook',
    where: 'Glasgow',
    kind: 'Grad',
    match: 74,
    tone: 'green',
  },
  {
    title: 'Brand Designer',
    company: 'Moss',
    where: 'Remote',
    kind: 'Part-time',
    match: 87,
    tone: 'yellow',
  },
];
