import { ChevronLeft, ChevronRight, Mail, X } from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { ApplicationDetail } from '../../../../../../shared/contracts/applications';
import type { OpportunityDetail } from '../../../../../../shared/contracts/job-discovery';
import {
  getApplication,
  getReviewOpportunity,
  listReviewOpportunities,
} from '../../../../../api';
import { RoleCardDialog } from '../../home/RoleCardDialog';
import { StageOverlay } from '../../../Stage';
import {
  highlightsOf,
  sentLine,
  timelineOf,
  type Requirement,
  type StepAction,
} from './applicationView';
import { useApplicationNote } from './useApplicationNote';
import { useLookingFor } from './useLookingFor';
import { StatusMenu, StatusPill } from './StatusMenu';
import { statusOf, type TrackerStatus } from './status';
import { Timeline } from './Timeline';
import { moveApplication } from './useTracker';
import '../../home/TailoredCvsWindow.css';
import './ApplicationDialog.css';

/** The role an application was made from, if any. */
type Origin = { role: OpportunityDetail | null };

/** Roles listed per page while looking for the ones you applied to. */
const ROLES_PAGE = 50;

/**
 * Buttons on the timeline for features that aren't built yet. Each shows
 * only once it's given a handler here, so nothing on screen does nothing.
 */
export type LaterActions = Partial<
  Record<
    Exclude<StepAction, 'downloadCv' | 'applyOnSite' | 'heardBack'>,
    (applicationId: string) => void
  >
>;

/** Each role's opportunity id, by the application it became. */
async function roleIdsByApplication(): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  let cursor: string | undefined;

  do {
    const page = await listReviewOpportunities({
      decision: 'all',
      limit: ROLES_PAGE,
      cursor,
    });
    for (const role of page.items)
      if (role.applicationId) ids.set(role.applicationId, role.opportunityId);
    cursor = page.nextCursor ?? undefined;
  } while (cursor);

  return ids;
}

function postingOf(origin: Origin, detail: ApplicationDetail): string | null {
  return (
    origin.role?.canonicalUrl ??
    origin.role?.latestSource?.discoveredUrl ??
    detail.application.jobUrl
  );
}

/**
 * One application from history: where it's at (tap the pill to move it),
 * the job ad's facts, what they're looking for and your notes, and
 * a timeline whose current step says what to do next. The arrows step
 * through the others without closing.
 */
export function ApplicationDialog({
  ids,
  index,
  onIndex,
  onClose,
  onChanged,
  inboxWatched = false,
  later = {},
}: {
  /** The applications in history, in the order shown there. */
  ids: string[];
  index: number;
  onIndex: (index: number) => void;
  onClose: () => void;
  /** Something about an application changed (its status). */
  onChanged: () => void;
  inboxWatched?: boolean;
  later?: LaterActions;
}) {
  const id = ids[index];
  const [detail, setDetail] = useState<ApplicationDetail | null>(null);
  const [roleIds, setRoleIds] = useState<Map<string, string> | null>(null);
  const [role, setRole] = useState<OpportunityDetail | null>(null);
  const [failed, setFailed] = useState(false);
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const [seeRole, setSeeRole] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const box = useRef<HTMLElement>(null);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      setDetail(await getApplication(id));
    } catch {
      setFailed(true);
    }
  }, [id]);

  useEffect(() => {
    setDetail(null);
    setNote(null);
    setMenu(null);
    void load();
  }, [load]);

  useEffect(() => {
    let live = true;
    void roleIdsByApplication()
      .catch(() => new Map<string, string>())
      .then((found) => live && setRoleIds(found));
    return () => {
      live = false;
    };
  }, []);

  // The role behind the application shown (made by hand: none).
  const roleId = roleIds?.get(id) ?? null;
  useEffect(() => {
    setRole(null);
    if (!roleId) return;

    let live = true;
    void getReviewOpportunity(roleId)
      .catch(() => null)
      .then((found) => live && setRole(found));
    return () => {
      live = false;
    };
  }, [roleId]);

  const notes = useApplicationNote(detail);
  const origin: Origin = { role };

  // Ticked for what you've told Kopi; she asks about the rest.
  const asks = useLookingFor({
    application: detail?.application ?? null,
    role,
    hidden: Boolean(menu) || seeRole,
  });

  const step = (by: number) => {
    const next = index + by;
    if (next < 0 || next >= ids.length) return;
    void notes.save();
    onIndex(next);
  };

  const close = () => {
    void notes.save();
    onClose();
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (menu || seeRole) return;
      if (event.key === 'Escape') close();
      const typing = event.target instanceof HTMLTextAreaElement;
      if (typing) return;
      if (event.key === 'ArrowLeft') step(-1);
      if (event.key === 'ArrowRight') step(1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const move = async (next: TrackerStatus) => {
    setMenu(null);
    if (!detail || next === statusOf(detail.application)) return;

    setBusy(true);
    setNote(null);
    try {
      await moveApplication(id, next);
      await load();
      onChanged();
    } catch {
      setNote('That status didn’t save. Try again?');
    } finally {
      setBusy(false);
    }
  };

  if (!detail)
    return (
      <Frame
        box={box}
        label="Application"
        index={index}
        total={ids.length}
        onStep={step}
        onClose={close}
      >
        <p className="taste-app-loading" role="status">
          {failed ? 'This application couldn’t be loaded.' : 'Loading…'}
        </p>
      </Frame>
    );

  const { application } = detail;
  const status = statusOf(application);
  const posting = postingOf(origin, detail);

  const act = (action: StepAction) => {
    if (action === 'applyOnSite') {
      if (posting) window.open(posting, '_blank', 'noopener');
      void move('applied');
    }
    if (action === 'heardBack') void move('heard');
    const handler = later[action as keyof LaterActions];
    handler?.(id);
  };

  const available = (action: StepAction) => {
    // Generated CVs aren't linked to their role yet.
    if (action === 'downloadCv') return false;
    if (action === 'applyOnSite') return Boolean(posting);
    if (action === 'heardBack') return true;
    return Boolean(later[action as keyof LaterActions]);
  };

  return (
    <Frame
      box={box}
      label={`${application.roleTitle} at ${application.companyName}`}
      index={index}
      total={ids.length}
      onStep={step}
      onClose={close}
    >
      <Header
        detail={detail}
        origin={origin}
        posting={posting}
        inboxWatched={inboxWatched}
        menuOpen={!!menu}
        busy={busy}
        onMenu={(anchor) => setMenu(menu ? null : anchor)}
        onSeeRole={() => setSeeRole(true)}
      />

      <div className="taste-app-columns">
        <div className="taste-app-left">
          <Highlights detail={detail} origin={origin} />
          <LookingFor asks={asks} />
          <Notes notes={notes} />
        </div>

        <Timeline
          steps={timelineOf({ ...detail, role, inboxWatched })}
          company={application.companyName}
          available={available}
          busy={busy}
          onAction={act}
        />
      </div>

      {note && (
        <p className="taste-app-note" role="status">
          {note}
        </p>
      )}

      {menu && box.current && (
        <StatusMenu
          anchor={menu}
          within={box.current}
          current={status}
          onPick={(next) => void move(next)}
          onClose={() => setMenu(null)}
        />
      )}

      {seeRole && origin.role && (
        <RoleCardDialog
          opportunityId={origin.role.opportunityId}
          onClose={() => setSeeRole(false)}
        />
      )}
    </Frame>
  );
}

/** The glass window, its title bar, arrows and close. */
function Frame({
  box,
  label,
  index,
  total,
  onStep,
  onClose,
  children,
}: {
  box: React.RefObject<HTMLElement | null>;
  label: string;
  index: number;
  total: number;
  onStep: (by: number) => void;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <StageOverlay>
      <div className="taste-cvs-backdrop" onClick={onClose}>
        <section
          ref={box}
          className="taste-cvs taste-app"
          role="dialog"
          aria-modal="true"
          aria-label={label}
          onClick={(event) => event.stopPropagation()}
        >
          <header className="taste-cvs-title">
            <h2>APPLICATION</h2>
            <nav className="taste-app-steps" aria-label="Applications">
              <button
                type="button"
                aria-label="Previous application"
                disabled={index === 0}
                onClick={() => onStep(-1)}
              >
                <ChevronLeft aria-hidden="true" />
              </button>
              <span aria-live="polite">
                {index + 1} of {total}
              </span>
              <button
                type="button"
                aria-label="Next application"
                disabled={index >= total - 1}
                onClick={() => onStep(1)}
              >
                <ChevronRight aria-hidden="true" />
              </button>
            </nav>
            <button type="button" aria-label="Close" onClick={onClose}>
              <X aria-hidden="true" />
            </button>
          </header>
          <div className="taste-app-body">{children}</div>
        </section>
      </div>
    </StageOverlay>
  );
}

function Header({
  detail,
  origin,
  posting,
  inboxWatched,
  menuOpen,
  busy,
  onMenu,
  onSeeRole,
}: {
  detail: ApplicationDetail;
  origin: Origin;
  posting: string | null;
  inboxWatched: boolean;
  menuOpen: boolean;
  busy: boolean;
  onMenu: (anchor: HTMLElement) => void;
  onSeeRole: () => void;
}) {
  const { application } = detail;
  const sent = sentLine(application);
  const initial = application.companyName.trim().charAt(0).toUpperCase();

  return (
    <div className="taste-app-head">
      <span className="taste-app-tile" aria-hidden="true">
        {initial}
      </span>
      <div className="taste-app-what">
        <h3>{application.roleTitle}</h3>
        <p>
          {application.companyName}
          {sent && ` · ${sent}`}
          {origin.role && (
            <>
              {' · '}
              <button type="button" onClick={onSeeRole}>
                See role
              </button>
            </>
          )}
          {posting && (
            <>
              {' · '}
              <a href={posting} target="_blank" rel="noreferrer">
                Job ad ↗
              </a>
            </>
          )}
        </p>
      </div>
      <div className="taste-app-where">
        <StatusPill
          status={statusOf(application)}
          label={application.roleTitle}
          open={menuOpen}
          busy={busy}
          onOpen={onMenu}
        />
        {inboxWatched && (
          <p className="taste-app-watching">
            <Mail aria-hidden="true" /> Watching your inbox
          </p>
        )}
      </div>
    </div>
  );
}

function Highlights({
  detail,
  origin,
}: {
  detail: ApplicationDetail;
  origin: Origin;
}) {
  const highlights = highlightsOf(detail.application, origin.role);
  if (highlights.length === 0) return null;

  return (
    <dl className="taste-app-facts">
      {highlights.map((item) => (
        <div key={item.label}>
          <dt>{item.label}</dt>
          <dd>{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function LookingFor({ asks }: { asks: Requirement[] }) {
  if (asks.length === 0) return null;
  const shown = asks.filter((ask) => ask.shown).length;

  return (
    <section className="taste-app-card" aria-label="What they’re looking for">
      <header>
        <h4>What they’re looking for</h4>
        <span className="taste-app-count">
          your profile shows {shown} of {asks.length}
        </span>
      </header>
      <ul className="taste-app-asks">
        {asks.map((ask) => (
          <li key={ask.text} data-shown={ask.shown}>
            <span className="taste-app-box" aria-hidden="true">
              {ask.shown ? '✓' : ''}
            </span>
            <span className="taste-app-sr">
              {ask.shown ? 'Your profile shows: ' : 'Not in your profile yet: '}
            </span>
            {ask.text}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Notes({ notes }: { notes: ReturnType<typeof useApplicationNote> }) {
  return (
    <section className="taste-app-notes">
      <label htmlFor="taste-app-notes">Your notes</label>
      <textarea
        id="taste-app-notes"
        value={notes.text}
        placeholder="Recruiter’s name, interview prep, anything to remember"
        maxLength={10000}
        onChange={(event) => notes.setText(event.target.value)}
        onBlur={() => void notes.save()}
      />
      {notes.state !== 'idle' && (
        <p className="taste-app-saved" role="status">
          {notes.state === 'saving'
            ? 'Saving…'
            : notes.state === 'saved'
              ? 'Saved'
              : 'Your note didn’t save. Try again?'}
        </p>
      )}
    </section>
  );
}
