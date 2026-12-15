import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/main/core/db/database';
import {
  openConnection,
  type SqliteDatabase,
} from '../src/main/core/db/connection';
import { MIGRATIONS } from '../src/main/core/db/migrations';
import { runMigrations } from '../src/main/core/db/migrator';
import { normalizedName } from '../src/main/core/db/normalized-name';
import {
  Companies,
  companyObservation,
  type CompanyObservation,
} from '../src/main/modules/job-discovery/companies';
import { atsTarget } from '../src/main/modules/job-discovery/ats-lookup';
import { verifyJobDescription } from '../src/main/modules/job-discovery/jd-verifier';
import type { PageReadResult } from '../src/shared/contracts';

const FIRST = '2026-12-04T10:00:00.000Z';
const LATER = '2026-12-04T11:00:00.000Z';

let directory: string;
let filename: string;
let db: SqliteDatabase;
let companies: Companies;

beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-companies-'));
  filename = path.join(directory, 'app.sqlite');
  db = openDatabase(filename).db;
  companies = new Companies(db);
});

afterEach(() => {
  db.close();
  fs.rmSync(directory, { recursive: true, force: true });
});

function observation(name = 'Acme'): CompanyObservation {
  return {
    name,
    verifiedWebsiteUrl: null,
    source: {
      type: 'careers_site',
      url: 'https://careers.acme.example',
      provider: null,
      boardIdentifier: null,
    },
  };
}

function companyRows() {
  return db.prepare('SELECT * FROM companies ORDER BY name').all();
}

function sourceRows() {
  return db.prepare('SELECT * FROM company_job_sources ORDER BY url').all();
}

describe('registry persistence', () => {
  it('upgrades the prior schema without modifying rows and survives reopen', () => {
    db.close();
    fs.rmSync(filename);
    db = openConnection(filename);
    runMigrations(
      db,
      MIGRATIONS.filter((migration) => migration.version <= 24),
    );
    db.prepare(`INSERT INTO settings VALUES ('prior', '{"keep":true}', ?)`).run(
      FIRST,
    );
    const prior = db.prepare('SELECT * FROM settings').all();

    expect(runMigrations(db).appliedVersions).toEqual([25, 26]);
    expect(db.prepare('SELECT * FROM settings').all()).toEqual(prior);
    companies = new Companies(db);
    companies.observe(observation(), FIRST);
    const persisted = [companyRows(), sourceRows()];
    db.close();

    const reopened = openDatabase(filename);
    db = reopened.db;
    expect(reopened.migration.appliedVersions).toEqual([]);
    expect([companyRows(), sourceRows()]).toEqual(persisted);
    expect(db.prepare('SELECT * FROM settings').all()).toEqual(prior);
    expect(db.pragma('foreign_key_check')).toEqual([]);
    expect(db.pragma('integrity_check', { simple: true })).toBe('ok');
  });

  it('keeps stable IDs/display/timestamps on name variants and source refresh', () => {
    companies.observe(observation('  ÉCOLE\t Société  '), FIRST);
    const [company] = companyRows();
    const [source] = sourceRows();

    companies.observe(observation('école\n\u00a0société'), LATER);
    companies.observe(observation('École Société'), FIRST);

    expect(companyRows()).toEqual([company]);
    expect(companyRows()[0]).toMatchObject({
      name: 'ÉCOLE Société',
      name_key: 'école société',
      website_url: null,
      created_at: FIRST,
      updated_at: FIRST,
    });
    expect(sourceRows()).toEqual([
      { ...(source as object), last_verified_at: LATER },
    ]);
  });

  it('preserves punctuation, accents, suffixes and business names on shared sources', () => {
    const names = [
      'Apple',
      'Apple Inc.',
      'Apple, Inc.',
      'Amazon',
      'AWS',
      'Amazon Web Services LLC',
      'École',
      'Ecole',
    ];

    for (const name of names) {
      const item = observation(name);
      item.verifiedWebsiteUrl = 'https://shared.example/';
      companies.observe(item, FIRST);
      companies.observe(
        {
          ...item,
          source: {
            type: 'ats_board',
            url: 'https://boards.greenhouse.io/shared',
            provider: 'greenhouse',
            boardIdentifier: 'shared',
          },
        },
        FIRST,
      );
    }

    expect(companyRows()).toHaveLength(names.length);
    expect(sourceRows()).toHaveLength(names.length * 2);
    expect(
      db
        .prepare(
          `SELECT c.name FROM companies c JOIN company_job_sources s
        ON s.company_id=c.id WHERE s.url=? ORDER BY c.name`,
        )
        .all('https://boards.greenhouse.io/shared'),
    ).toHaveLength(names.length);
  });

  it('supports multiple origins and boards per company and current board URLs', () => {
    const item = observation();
    const board = {
      ...item,
      source: {
        type: 'ats_board',
        url: 'https://boards.greenhouse.io/acme',
        provider: 'greenhouse',
        boardIdentifier: 'acme',
      },
    } satisfies CompanyObservation;
    companies.observe(item, FIRST);
    companies.observe(
      {
        ...item,
        source: { ...item.source, url: 'http://careers.acme.example:8080' },
      },
      FIRST,
    );
    companies.observe(board, FIRST);
    const original = db
      .prepare("SELECT * FROM company_job_sources WHERE type='ats_board'")
      .get();
    const newer = {
      ...board,
      source: { ...board.source, url: 'https://job-boards.greenhouse.io/acme' },
    };
    companies.observe(newer, LATER);
    companies.observe(board, FIRST);
    companies.observe(
      {
        ...board,
        source: { ...board.source, boardIdentifier: 'acme-other' },
      },
      FIRST,
    );

    expect(companyRows()).toHaveLength(1);
    expect(sourceRows()).toHaveLength(4);
    expect(
      db
        .prepare(
          "SELECT * FROM company_job_sources WHERE board_identifier='acme'",
        )
        .get(),
    ).toEqual({
      ...(original as object),
      url: newer.source.url,
      last_verified_at: LATER,
    });
    expect(companyRows()[0]).toMatchObject({ updated_at: FIRST });
  });

  it('fills only an absent independently verified website and retains conflicts', () => {
    companies.observe(observation(), FIRST);
    const item = {
      ...observation(),
      verifiedWebsiteUrl: 'https://acme.example/',
    };
    companies.observe(item, LATER);
    const [filled] = companyRows();

    companies.observe(observation(), '2026-12-04T12:00:00.000Z');
    companies.observe(
      { ...item, verifiedWebsiteUrl: 'https://other.example/' },
      LATER,
    );

    expect(companyRows()).toEqual([filled]);
    expect(filled).toMatchObject({
      website_url: item.verifiedWebsiteUrl,
      created_at: FIRST,
      updated_at: LATER,
    });
  });

  it('rolls back both inserts and metadata changes when source persistence fails', () => {
    companies.observe(observation(), FIRST);
    const before = [companyRows(), sourceRows()];
    db.exec(`CREATE TRIGGER fail_source BEFORE INSERT ON company_job_sources
      BEGIN SELECT RAISE(ABORT, 'synthetic source failure'); END;`);

    expect(() =>
      companies.observe(observation('New Employer'), LATER),
    ).toThrow();
    expect(() =>
      companies.observe(
        {
          ...observation(),
          verifiedWebsiteUrl: 'https://acme.example/',
        },
        LATER,
      ),
    ).toThrow();

    expect([companyRows(), sourceRows()]).toEqual(before);
  });

  it('serializes contending connections and enforces repeat ingestion identity', () => {
    const other = openConnection(filename, { busyTimeoutMs: 1 });
    const second = new Companies(other);
    db.transaction(() => {
      companies.observe(observation(), FIRST);
      expect(() => second.observe(observation(' ACME '), LATER)).toThrow(
        /locked/,
      );
    }).immediate();

    second.observe(observation(' ACME '), LATER);
    other.close();
    expect(companyRows()).toHaveLength(1);
    expect(sourceRows()).toHaveLength(1);
    expect(sourceRows()[0]).toMatchObject({ last_verified_at: LATER });
  });
});

describe('SQLite invariants', () => {
  it.each(['ÉCOLE\tSociété', 'İSTANBUL', 'Σ Εταιρεία', 'ẞ GmbH'])(
    'uses the same non-ASCII matching key for %s in SQLite and application code',
    (name) => {
      companies.observe(observation(name), FIRST);
      expect(db.prepare('SELECT normalized_name(?) AS key').get(name)).toEqual({
        key: normalizedName(name),
      });
      expect(() =>
        db
          .prepare(
            `INSERT INTO companies VALUES ('duplicate', ?, ?, NULL, ?, ?)`,
          )
          .run(name, normalizedName(name), FIRST, FIRST),
      ).toThrow(/UNIQUE/);
      expect(() =>
        db
          .prepare(
            `INSERT INTO companies VALUES ('bad-key', ?, 'wrong', NULL, ?, ?)`,
          )
          .run(name, FIRST, FIRST),
      ).toThrow(/CHECK/);
    },
  );

  it('rejects blank names and invalid or orphaned sources, including null ATS fields', () => {
    expect(() =>
      db
        .prepare(`INSERT INTO companies VALUES ('blank', ?, '', NULL, ?, ?)`)
        .run('\t\u00a0', FIRST, FIRST),
    ).toThrow(/CHECK/);
    companies.observe(observation(), FIRST);
    const company = db.prepare('SELECT id FROM companies').get() as {
      id: string;
    };
    const insert = db.prepare(
      `INSERT INTO company_job_sources VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    const invalid = [
      ['unknown', 'https://careers.example', null, null],
      ['careers_site', 'https://careers.example', 'greenhouse', null],
      ['careers_site', 'https://careers.example', null, 'acme'],
      ['ats_board', 'https://boards.example/acme', null, 'acme'],
      ['ats_board', 'https://boards.example/acme', 'greenhouse', null],
      ['ats_board', 'https://boards.example/acme', '\t', 'acme'],
      ['ats_board', 'https://boards.example/acme', 'greenhouse', ' '],
      ['careers_site', '', null, null],
      ['careers_site', '\t\u00a0', null, null],
    ];
    for (const fields of invalid) {
      expect(() =>
        insert.run(crypto.randomUUID(), company.id, ...fields, FIRST),
      ).toThrow(/CHECK/);
    }
    expect(() =>
      insert.run(
        'orphan',
        'missing',
        'careers_site',
        'https://example.com',
        null,
        null,
        FIRST,
      ),
    ).toThrow(/FOREIGN KEY/);
    expect(() =>
      insert.run(
        'duplicate',
        company.id,
        'careers_site',
        observation().source.url,
        null,
        null,
        FIRST,
      ),
    ).toThrow(/UNIQUE/);
    insert.run(
      'board',
      company.id,
      'ats_board',
      'https://boards.example/acme',
      'greenhouse',
      'acme',
      FIRST,
    );
    expect(() =>
      insert.run(
        'duplicate-board',
        company.id,
        'ats_board',
        'https://alias.example/acme',
        'greenhouse',
        'acme',
        FIRST,
      ),
    ).toThrow(/UNIQUE/);
  });
});

// Synthetic accepted listing; no live employer/board availability is claimed.
function listing(
  url = 'https://careers.acme.example/jobs/123?ref=search#role',
) {
  const page: PageReadResult = {
    requestedUrl: url,
    url,
    title: 'Software Intern - Acme',
    status: 200,
    text:
      'Acme is hiring a Software Intern in London. Responsibilities include ' +
      'developing reliable software and working with the engineering team. ' +
      'Requirements include TypeScript, Python and clear communication.',
    html: '<main>synthetic job</main>',
    providerId: 'fixture',
    browserId: 'fixture',
    truncated: { html: false, text: false },
  };
  const candidate = {
    company: 'Acme',
    title: 'Software Intern',
    location: 'London',
  };
  const verdict = verifyJobDescription(page, candidate);
  expect(verdict.kind).toBe('job_description');

  return { page, company: candidate.company, evidence: verdict.evidence };
}

describe('accepted source extraction', () => {
  it.each([
    [
      'https://Careers.Acme.example:443/jobs/1?q=x#job',
      'https://careers.acme.example',
    ],
    [
      'http://careers.acme.example:8080/jobs/2',
      'http://careers.acme.example:8080',
    ],
    ['https://jobs.acme.example/jobs/3', 'https://jobs.acme.example'],
  ])(
    'stores only the distinct normalized employer origin for %s',
    (url, origin) => {
      expect(companyObservation(listing(url))).toEqual({
        name: 'Acme',
        verifiedWebsiteUrl: null,
        source: {
          type: 'careers_site',
          url: origin,
          provider: null,
          boardIdentifier: null,
        },
      });
    },
  );

  it.each([
    [
      'https://job-boards.greenhouse.io/Acme/jobs/42?ref=x',
      'greenhouse',
      'Acme',
      'https://boards.greenhouse.io/Acme',
    ],
    [
      'https://boards.greenhouse.io/Acme/jobs/43',
      'greenhouse',
      'Acme',
      'https://boards.greenhouse.io/Acme',
    ],
    [
      'https://jobs.lever.co/Acme/11111111-1111-4111-8111-111111111111/apply',
      'lever',
      'global:Acme',
      'https://jobs.lever.co/Acme',
    ],
    [
      'https://jobs.eu.lever.co/Acme/11111111-1111-4111-8111-111111111111',
      'lever',
      'eu:Acme',
      'https://jobs.eu.lever.co/Acme',
    ],
    [
      'https://jobs.ashbyhq.com/Acme/11111111-1111-4111-8111-111111111111/application',
      'ashby',
      'Acme',
      'https://jobs.ashbyhq.com/Acme',
    ],
    [
      'https://apply.workable.com/Acme/j/123456789A/apply',
      'workable',
      'Acme',
      'https://apply.workable.com/Acme',
    ],
  ])(
    'reuses handler board metadata for %s',
    (url, provider, identifier, boardUrl) => {
      expect(companyObservation(listing(url))?.source).toEqual({
        type: 'ats_board',
        url: boardUrl,
        provider,
        boardIdentifier: identifier,
      });
    },
  );

  it('retains verified retrieval board metadata for a boardless canonical posting', () => {
    const accepted = listing('https://apply.workable.com/j/123456789A');
    const target = atsTarget('https://apply.workable.com/acme/j/123456789A')!;

    expect(
      companyObservation({ ...accepted, ats: target })?.source,
    ).toMatchObject({
      type: 'ats_board',
      url: 'https://apply.workable.com/acme',
      boardIdentifier: 'acme',
    });
    expect(companyObservation(accepted)).toBeNull();
  });

  it('skips unverified names, brand-only evidence, unknown hosts and incomplete ATS metadata', () => {
    const accepted = listing();
    expect(companyObservation({ ...accepted, company: null })).toBeNull();
    expect(companyObservation({ ...accepted, company: ' ' })).toBeNull();
    expect(companyObservation({ ...accepted, company: 'Acme LLC' })).toBeNull();
    expect(
      companyObservation({
        ...accepted,
        evidence: { ...accepted.evidence, companyBasis: 'employer_brand' },
      }),
    ).toBeNull();
    expect(
      companyObservation(listing('https://unknown-ats.example/jobs/42')),
    ).toBeNull();
    expect(
      companyObservation(listing('https://acme.myworkdayjobs.com/jobs/42')),
    ).toBeNull();
    const target = atsTarget('https://boards.greenhouse.io/acme/jobs/42')!;
    expect(
      companyObservation({
        ...accepted,
        ats: {
          ...target,
          provider: { ...target.provider, boardSource: () => null },
        },
      }),
    ).toBeNull();
  });

  it.each([
    'not a URL',
    'ftp://careers.acme.example/job',
    'https://user:secret@careers.acme.example/job',
  ])('skips unsafe accepted URL %s without creating records', (url) => {
    const accepted = listing();
    expect(
      companyObservation({ ...accepted, page: { ...accepted.page, url } }),
    ).toBeNull();
    expect(companyRows()).toEqual([]);
    expect(sourceRows()).toEqual([]);
  });
});
