import type { PageReadResult } from '../../../shared/contracts';
import type { SqliteDatabase } from '../../core/db/connection';
import { cleanName, normalizedName } from '../../core/db/normalized-name';
import { atsTarget, type AtsTarget } from './ats-lookup';
import type { Verification } from './jd-verifier';

export type CompanyJobSource =
  | {
      type: 'careers_site';
      url: string;
      provider: null;
      boardIdentifier: null;
    }
  | {
      type: 'ats_board';
      url: string;
      provider: string;
      boardIdentifier: string;
    };

export interface CompanyObservation {
  /** Full employer name supported by the accepted canonical document. */
  name: string;
  /** Only independent corporate-site evidence may supply this value. */
  verifiedWebsiteUrl: string | null;
  source: CompanyJobSource;
}

export interface AcceptedCompanyListing {
  page: PageReadResult;
  company: string | null;
  evidence: Verification['evidence'];
  /** Present only for the successful, verified ATS retrieval. */
  ats?: AtsTarget;
}

function httpUrl(raw: string): URL | null {
  if (!URL.canParse(raw)) return null;

  const url = new URL(raw);
  const http = url.protocol === 'https:' || url.protocol === 'http:';

  return http && !url.username && !url.password ? url : null;
}

/** Pure projection of accepted evidence. Never retrieves or enriches a source. */
export function companyObservation(
  listing: AcceptedCompanyListing,
): CompanyObservation | null {
  const { page, company, evidence } = listing;
  if (!company || !evidence.company || evidence.companyBasis !== 'exact_name')
    return null;

  const name = cleanName(company);
  // The verifier also permits punctuation-insensitive and brand-only matches.
  // Those cannot establish a full legal/business-unit name for this registry.
  if (!name || !normalizedName(page.text).includes(normalizedName(name)))
    return null;

  const url = httpUrl(page.url);
  if (!url) return null;

  const target = listing.ats ?? atsTarget(url.href);
  if (target) {
    const board = target.provider.boardSource(target.identity);
    if (!board || !board.identifier.trim() || !httpUrl(board.url)) return null;

    return {
      name,
      verifiedWebsiteUrl: null,
      source: {
        type: 'ats_board',
        url: board.url,
        provider: target.identity.provider,
        boardIdentifier: board.identifier,
      },
    };
  }

  if (evidence.sourceAuthority !== 'employer') return null;

  return {
    name,
    verifiedWebsiteUrl: null,
    source: {
      type: 'careers_site',
      url: url.origin,
      provider: null,
      boardIdentifier: null,
    },
  };
}

/** Internal domain entry point. Writes are synchronous, local and atomic. */
export class Companies {
  constructor(private readonly db: SqliteDatabase) {}

  observe(observation: CompanyObservation, at: string): void {
    const name = cleanName(observation.name);
    if (!name) return;

    this.db
      .transaction(() => {
        const companyId = this.upsertCompany(observation, name, at);

        this.upsertSource(companyId, observation.source, at);
      })
      .immediate();
  }

  private upsertCompany(
    observation: CompanyObservation,
    name: string,
    at: string,
  ): string {
    const website = observation.verifiedWebsiteUrl;
    const websiteUrl = website ? (httpUrl(website)?.href ?? null) : null;
    const company = this.db
      .prepare(
        `INSERT INTO companies
          (id, name, name_key, website_url, created_at, updated_at)
        VALUES (@id, @name, @key, @website, @at, @at)
        ON CONFLICT(name_key) DO UPDATE SET
          website_url = excluded.website_url,
          updated_at = max(companies.updated_at, excluded.updated_at)
        WHERE companies.website_url IS NULL
          AND excluded.website_url IS NOT NULL
        RETURNING id`,
      )
      .get({
        id: crypto.randomUUID(),
        name,
        key: normalizedName(name),
        website: websiteUrl,
        at,
      }) as { id: string } | undefined;

    if (company) return company.id;

    const existing = this.db
      .prepare('SELECT id FROM companies WHERE name_key = ?')
      .get(normalizedName(name)) as { id: string };

    return existing.id;
  }

  private upsertSource(
    companyId: string,
    source: CompanyJobSource,
    at: string,
  ): void {
    this.db
      .prepare(
        `INSERT INTO company_job_sources
          (id, company_id, type, url, provider, board_identifier,
            last_verified_at)
        VALUES (@id, @companyId, @type, @url, @provider, @boardIdentifier, @at)
        ON CONFLICT DO UPDATE SET
          url = CASE WHEN excluded.last_verified_at >= last_verified_at
            THEN excluded.url ELSE url END,
          last_verified_at = max(last_verified_at, excluded.last_verified_at)`,
      )
      .run({ id: crypto.randomUUID(), companyId, ...source, at });
  }
}
