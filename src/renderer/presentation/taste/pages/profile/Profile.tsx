import {
  Check,
  ChevronDown,
  ChevronUp,
  Pencil,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import {
  createTarget,
  deleteTarget,
  replaceConfirmedSkills,
  updateTarget,
} from '../../../../api';
import { QUOTES, quoteOfTheDay } from './quotes';
import { Companion } from '../../companion/Companion';
import { readHood } from '../../companion/hoods';
import { aimSearch, startSearch } from '../../search/searchSetup';
import React, {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Stage } from '../../Stage';
import { Celebration } from './Celebration';
import { useKopi } from '../../kopi/GlobalKopi';
import { pool } from '../../skills/skillTalk';
import { FilesWindow } from './FilesWindow';
import { SearchWindow } from '../../search/SearchWindow';
import { SettingsWindow } from '../settings/SettingsWindow';
import { ApplicationDialog } from '../jobs/applications/ApplicationDialog';
import box from './assets/box.png';
import coral from './assets/coral.png';
import dots from './assets/dots.png';
import folderBackSheet from './assets/folder-back-sheet.png';
import folderFace from './assets/folder-face.png';
import folderFold from './assets/folder-fold.png';
import folderFrontSheet from './assets/folder-front-sheet.png';
import flower00 from './assets/flower-00.png';
import flower01 from './assets/flower-01.png';
import flower02 from './assets/flower-02.png';
import flower03 from '../../assets/flower-03.png';
import flower04 from './assets/flower-04.png';
import flower05 from './assets/flower-05.png';
import flower06 from './assets/flower-06.png';
import flower07 from './assets/flower-07.png';
import flower08 from './assets/flower-08.png';
import flower09 from './assets/flower-09.png';
import flower10 from './assets/flower-10.png';
import flower11 from './assets/flower-11.png';
import flower12 from './assets/flower-12.png';
import flower13 from './assets/flower-13.png';
import flower14 from './assets/flower-14.png';
import flower15 from './assets/flower-15.png';
import flower16 from './assets/flower-16.png';
import flower17 from './assets/flower-17.png';
import flower18 from './assets/flower-18.png';
import flower19 from './assets/flower-19.png';
import heart from '../../assets/heart.png';
import raisedHand from '../../assets/raised-hand.png';
import stampPaper from './assets/stamp-paper.png';
import {
  DEFAULT_MONTHLY_GOAL,
  daysWithUs,
  gardenMood,
  gardenOf,
  sentAt,
  sentThisMonth,
  shortDate,
  stampTime,
  idCardLook,
} from './profileStats';
import { useProfileData, type ProfileData } from './useProfileData';
import './Profile.css';

const flowers = [
  flower00,
  flower01,
  flower02,
  flower03,
  flower04,
  flower05,
  flower06,
  flower07,
  flower08,
  flower09,
  flower10,
  flower11,
  flower12,
  flower13,
  flower14,
  flower15,
  flower16,
  flower17,
  flower18,
  flower19,
];

/** Shown until member numbers are handed out in order (#22). */
const MEMBER_PLACEHOLDER = '—';
const GOAL_KEY = 'kompas.taste.monthlyGoal';
const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
/** Rows the stamp log shows at once; the chevrons move by a page. */
const STAMP_ROWS = 13;
/** Badge colours in the stamp log, picked by company name. */
const BADGE_COLOURS = [
  '#ff5fae',
  '#30c46c',
  '#ffcf3d',
  '#d9d6cc',
  '#5ec8a7',
  '#1d1930',
  '#3d63ff',
  '#ff8a3d',
];
/** How long the stars sprinkle after a role is added. */
const SPARKLE_MS = 2600;
const STICKER_ICONS = [heart, raisedHand, heart, null, dots, null, raisedHand];

function readGoal(): number {
  try {
    const saved = Number(window.localStorage.getItem(GOAL_KEY));
    return saved > 0 ? saved : DEFAULT_MONTHLY_GOAL;
  } catch {
    return DEFAULT_MONTHLY_GOAL;
  }
}

function saveGoal(goal: number) {
  try {
    window.localStorage.setItem(GOAL_KEY, String(goal));
  } catch {
    // Storage can be unavailable; the goal then lasts this session.
  }
}

function colourFor(name: string): string {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return BADGE_COLOURS[hash % BADGE_COLOURS.length];
}

/** Where a point on the dial sits, from the centre at an angle (0 = up). */
function polar(cx: number, cy: number, r: number, degrees: number) {
  const radians = ((degrees - 90) * Math.PI) / 180;
  return [cx + r * Math.cos(radians), cy + r * Math.sin(radians)];
}

/** The monthly timer: sent so far against the goal, as a yellow wedge. */
/** An angry little face that shakes until the first application goes out. */
function AngryFace() {
  const [hot, setHot] = useState(false);

  return (
    <button
      type="button"
      className="taste-angry"
      data-hot={hot || undefined}
      aria-label="Nothing sent yet this month. Get applying!"
      onMouseEnter={() => setHot(true)}
      onMouseLeave={() => setHot(false)}
      onFocus={() => setHot(true)}
      onBlur={() => setHot(false)}
    >
      <svg
        className="taste-angry-boom"
        viewBox="0 0 120 100"
        aria-hidden="true"
      >
        <path
          d="M60 4l9 22 20-14-3 24 26-4-17 19 21 13-26 4 8 24-21-13-9 22-8-22-22 12 8-23-26-3 21-14-17-19 26 5-3-24 20 14z"
          fill="#ff5b2e"
        />
        <path
          d="M60 24l6 14 13-8-2 15 16-2-11 12 13 8-16 3 5 15-13-8-6 14-5-14-14 8 5-15-16-3 13-9-11-12 16 3-2-15 13 9z"
          fill="#ffd23f"
        />
      </svg>
      <span className="taste-angry-bubble" aria-hidden="true">
        Get applying!
      </span>
      <svg
        className="taste-angry-face"
        viewBox="0 0 100 100"
        aria-hidden="true"
      >
        <defs>
          <radialGradient id="taste-angry-skin" cx="40%" cy="32%" r="70%">
            <stop offset="0" stopColor="#ffb14a" />
            <stop offset="0.6" stopColor="#ff7a2f" />
            <stop offset="1" stopColor="#e5482a" />
          </radialGradient>
        </defs>
        <circle cx="50" cy="50" r="47" fill="url(#taste-angry-skin)" />
        <path
          d="M22 33l22 9M78 33l-22 9"
          stroke="#3a1206"
          strokeWidth="6.5"
          strokeLinecap="round"
        />
        <ellipse cx="35" cy="51" rx="5.5" ry="7" fill="#3a1206" />
        <ellipse cx="65" cy="51" rx="5.5" ry="7" fill="#3a1206" />
        <path
          d="M32 77c9-10 27-10 36 0"
          fill="none"
          stroke="#3a1206"
          strokeWidth="6"
          strokeLinecap="round"
        />
      </svg>
    </button>
  );
}

function RoutineTimer({ sent, now }: { sent: number; now: Date }) {
  const [goal, setGoal] = useState(readGoal);
  const idle = sent === 0;
  const [editing, setEditing] = useState(false);
  const share = Math.min(sent / goal, 1);
  const cx = 247.6;
  const cy = 250.6;
  const reach = 420;
  const [ex, ey] = polar(cx, cy, reach, share * 360);
  const wedge =
    share >= 1
      ? 'M0 0h495v479H0z'
      : `M${cx} ${cy}L${cx} ${cy - reach}A${reach} ${reach} 0 ${
          share > 0.5 ? 1 : 0
        } 1 ${ex} ${ey}Z`;

  return (
    <section
      className="taste-timer"
      data-idle={idle || undefined}
      aria-label="Applications this month"
    >
      <svg viewBox="0 0 495 479" aria-hidden="true">
        <defs>
          <clipPath id="taste-timer-face">
            <rect x="16.47" y="90.59" width="462.35" height="320" rx="160" />
          </clipPath>
        </defs>
        <rect
          x="8.24"
          y="82.35"
          width="478.82"
          height="336.47"
          rx="168.24"
          fill="#ffe400"
        />
        <g clipPath="url(#taste-timer-face)">
          <rect
            x="0"
            y="0"
            width="495"
            height="479"
            fill={idle ? '#ffd21f' : '#0799f1'}
          />
          {share > 0 && <path d={wedge} fill="#ffe400" />}
          {Array.from({ length: 20 }, (_, index) => {
            const [x1, y1] = polar(cx, cy, 70, index * 18 + 9);
            const [x2, y2] = polar(cx, cy, 300, index * 18 + 9);
            return (
              <line
                key={index}
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke={idle ? '#8a6a00' : '#ffffff'}
                strokeOpacity={idle ? 0.22 : 0.28}
                strokeWidth="1.2"
              />
            );
          })}
        </g>
        {!idle && (
          <>
            <circle cx="306" cy="146" r="54" fill="#0799f1" />
            <circle cx="306" cy="146" r="45.3" fill="#2c2c2c" />
          </>
        )}
        <rect
          x="101"
          y="193"
          width="285"
          height="109"
          rx="54.5"
          fill="#ffe500"
        />
        <rect
          x="109"
          y="203"
          width="263"
          height="92"
          rx="43.5"
          fill="#2c2c2c"
        />
        <rect x="173" y="48" width="150" height="34" rx="2.35" fill="#ffe500" />
      </svg>

      <p className="taste-timer-label">THIS MONTH</p>
      {idle ? (
        <AngryFace />
      ) : (
        <p className="taste-timer-togo">
          <strong>{Math.max(goal - sent, 0)}</strong>
          <span>to go</span>
        </p>
      )}
      <div className="taste-timer-count">
        {editing ? (
          <label>
            <span className="taste-visually-hidden">Monthly goal</span>
            {sent}/
            <input
              type="number"
              min={1}
              max={999}
              defaultValue={goal}
              autoFocus
              onBlur={(event) => {
                const next = Math.round(Number(event.currentTarget.value));
                if (next > 0) {
                  setGoal(next);
                  saveGoal(next);
                }
                setEditing(false);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') event.currentTarget.blur();
                if (event.key === 'Escape') setEditing(false);
              }}
            />
          </label>
        ) : (
          <p>
            {sent}/{goal}
          </p>
        )}
        <button
          type="button"
          aria-label="Change your monthly goal"
          onClick={() => setEditing(true)}
        >
          <Pencil aria-hidden="true" />
        </button>
        <small>APPLICATION{sent === 1 ? '' : 'S'} SENT</small>
      </div>
      <span className="taste-visually-hidden">
        {now.toLocaleDateString('en-GB', { month: 'long' })}
      </span>
    </section>
  );
}

/** A flower for every day applications went out this month. */
function Garden({ data, now }: { data: ProfileData; now: Date }) {
  const garden = gardenOf(data.applications, now);
  const rows = garden.days.length / 7;
  const cell = Math.min(27.3, 130.6 / rows);

  return (
    <section className="taste-garden" aria-label="Garden progress">
      <h2>{garden.month}</h2>
      {garden.activeDays > 0 && (
        <p className="taste-garden-mood">{gardenMood(garden.activeDays)}</p>
      )}
      <img className="taste-garden-coral" src={coral} alt="" />
      <GardenQuote now={now} />
      <p className="taste-visually-hidden">
        {garden.activeDays} DAY{garden.activeDays === 1 ? '' : 'S'} IN BLOOM
      </p>
      <div className="taste-garden-weekdays" aria-hidden="true">
        {WEEKDAYS.map((day, index) => (
          <span key={index}>{day}</span>
        ))}
      </div>
      <ol
        className="taste-garden-grid"
        style={{ '--cell': `${cell}px` } as React.CSSProperties}
      >
        {garden.days.map((day, index) =>
          day ? (
            <li
              key={index}
              data-future={day.day > garden.today ? 'true' : undefined}
              title={`${day.day}: ${day.sent} sent`}
            >
              {day.sent > 0 ? (
                <img src={flowers[day.day % flowers.length]} alt="" />
              ) : day.day < garden.today ? (
                <b className="taste-garden-skull" aria-hidden="true">
                  💀
                </b>
              ) : (
                <span aria-hidden="true" />
              )}
            </li>
          ) : (
            <li key={index} aria-hidden="true" />
          ),
        )}
      </ol>
    </section>
  );
}

/** The lanyard ID card, which drops in when Profile opens. */
export function IdCard({
  data,
  now,
  onSettings,
}: {
  data: ProfileData;
  now: Date;
  /** Shows a gear on the card (on Profile, not onboarding) for Settings. */
  onSettings?: () => void;
}) {
  const { profile, targets, applications } = data;
  const name = profile.displayName.trim() || 'You';
  const dreamJob = targets[0]?.roleTitle ?? profile.currentRole ?? '—';
  const hood = readHood();
  const look = idCardLook(profile.id);

  return (
    <section
      className="taste-id"
      aria-label="Profile ID"
      data-pattern={look.pattern}
      style={
        {
          '--id-frame': look.colour.frame,
          '--id-ink': look.colour.ink,
          '--id-face': look.colour.face,
          '--id-accent': look.colour.accent,
        } as React.CSSProperties
      }
    >
      <div className="taste-id-strap" aria-hidden="true">
        <span className="taste-id-clasp" />
        <span className="taste-id-band" />
        <span className="taste-id-seam" />
      </div>
      <div className="taste-id-card">
        <span className="taste-id-slot" aria-hidden="true" />
        <div className="taste-id-face">
          {onSettings && (
            <button
              type="button"
              className="taste-id-settings"
              aria-label="Settings"
              title="Settings"
              onClick={onSettings}
            >
              <Settings aria-hidden="true" />
            </button>
          )}
          <p className="taste-id-since">
            {/* A real member number needs a counter service (#22). */}
            MEMBER NO. {MEMBER_PLACEHOLDER} · since{' '}
            {shortDate(profile.createdAt)}
          </p>
          <div className="taste-id-portrait">
            <Companion hood={hood} framing="head" label="Your companion" />
          </div>
          <dl className="taste-id-fields">
            <div>
              <dt>NAME</dt>
              <dd>
                <h1>{name}</h1>
              </dd>
            </div>
            <div>
              <dt>DREAM JOB</dt>
              <dd>{dreamJob}</dd>
            </div>
          </dl>
          <p className="taste-id-applied">
            <span>Applied</span>
            <strong>{applications.length}</strong>
            <span>Role{applications.length === 1 ? '' : 's'}</span>
          </p>
          <p className="taste-id-days">
            <strong>{daysWithUs(profile.createdAt, now)}</strong>
            <span>Days with us</span>
          </p>
        </div>
      </div>
    </section>
  );
}

/** The roles they're aiming for. */
function Targets({
  data,
  onAdded,
  onSettings,
}: {
  data: ProfileData;
  onAdded: () => Promise<void>;
  /** Open the search panel (levels, places, ways of working). */
  onSettings: () => void;
}) {
  const [adding, setAdding] = useState(false);
  // The pencil turns the list editable: rename a role, or bin it.
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);

  // A new role slides in, then stars sprinkle while the search starts.
  const add = async (title: string) => {
    const roleTitle = title.trim();
    if (!roleTitle) {
      setAdding(false);
      return;
    }

    setSaving(true);
    setProblem(null);
    try {
      const target = await createTarget({ roleTitle, active: true });
      await onAdded();
      setFresh(target.id);
      setAdding(false);
      window.setTimeout(() => setFresh(null), SPARKLE_MS);
      void aimSearch({ roles: [roleTitle] })
        .then((searchId) => (searchId ? startSearch(searchId) : undefined))
        .catch(() => undefined);
    } catch {
      setProblem('That role couldn’t be added.');
    } finally {
      setSaving(false);
    }
  };

  const rename = async (id: string, was: string, title: string) => {
    const roleTitle = title.trim();
    if (!roleTitle || roleTitle === was) return;
    setProblem(null);
    try {
      await updateTarget(id, { roleTitle });
      await onAdded();
    } catch {
      setProblem('That role couldn’t be renamed.');
    }
  };

  const remove = async (id: string) => {
    setProblem(null);
    try {
      await deleteTarget(id);
      await onAdded();
    } catch {
      setProblem('That role couldn’t be removed.');
    }
  };

  return (
    <section
      className="taste-targets"
      aria-label="What you’re looking for"
      data-editing={editing || undefined}
    >
      <div className="taste-targets-avatar">
        {/* Stands still; only bursts into life when a role is added. */}
        <Companion
          hood={readHood()}
          segment={fresh ? 'walk' : 'idle'}
          still={!fresh}
        />
      </div>
      <p className="taste-targets-badge">
        What you’re
        <br />
        looking for
      </p>
      <ul className="taste-targets-list">
        {data.targets.map((target, index) => (
          <li
            key={target.id}
            data-main={index === 0 ? 'true' : undefined}
            data-fresh={fresh === target.id || undefined}
          >
            {editing ? (
              <>
                <input
                  aria-label={`Rename ${target.roleTitle}`}
                  defaultValue={target.roleTitle}
                  maxLength={120}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') event.currentTarget.blur();
                    if (event.key === 'Escape') {
                      event.currentTarget.value = target.roleTitle;
                      event.currentTarget.blur();
                    }
                  }}
                  onBlur={(event) =>
                    void rename(
                      target.id,
                      target.roleTitle,
                      event.currentTarget.value,
                    )
                  }
                />
                <button
                  type="button"
                  className="taste-targets-delete"
                  aria-label={`Remove ${target.roleTitle}`}
                  onClick={() => void remove(target.id)}
                >
                  <Trash2 aria-hidden="true" />
                </button>
              </>
            ) : (
              target.roleTitle
            )}
          </li>
        ))}
        <li className="taste-targets-add">
          {adding ? (
            <input
              aria-label="Role you’re looking for"
              placeholder="Type a role…"
              maxLength={120}
              autoFocus
              disabled={saving}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void add(event.currentTarget.value);
                if (event.key === 'Escape') setAdding(false);
              }}
              onBlur={(event) => {
                if (!event.currentTarget.value.trim()) setAdding(false);
              }}
            />
          ) : (
            <button type="button" onClick={() => setAdding(true)}>
              + ADD NEW
            </button>
          )}
        </li>
      </ul>
      {fresh && (
        <div className="taste-targets-sparkles" role="status">
          {Array.from({ length: 14 }, (_, index) => (
            <span
              key={index}
              aria-hidden="true"
              style={
                {
                  '--x': `${(index * 37) % 100}%`,
                  '--delay': `${(index % 7) * 0.12}s`,
                } as React.CSSProperties
              }
            >
              ✦
            </span>
          ))}
          <p>Searching for roles…</p>
        </div>
      )}
      {problem && (
        <p className="taste-targets-problem" role="alert">
          {problem}
        </p>
      )}
      <div className="taste-targets-controls">
        <button
          type="button"
          aria-label="Search settings: levels, places and more"
          onClick={onSettings}
        >
          <Settings aria-hidden="true" />
        </button>
        <button
          type="button"
          aria-label={
            editing ? 'Done editing' : 'Edit the roles you’re looking for'
          }
          aria-pressed={editing}
          onClick={() => setEditing((on) => !on)}
        >
          {editing ? (
            <Check aria-hidden="true" />
          ) : (
            <Pencil aria-hidden="true" />
          )}
        </button>
      </div>
    </section>
  );
}

/** Application history, newest first, on a stamp-edged slip. */
function StampLog({
  data,
  now,
  active,
  onOpen,
}: {
  data: ProfileData;
  now: Date;
  /** The application open in the dialog: its stamp lifts. */
  active: string | null;
  onOpen: (index: number) => void;
}) {
  const [start, setStart] = useState(0);
  const items = data.applications;
  const shown = items.slice(start, start + STAMP_ROWS);

  // Stepping through applications in the dialog keeps its stamp in view.
  const activeIndex = items.findIndex((item) => item.id === active);
  useEffect(() => {
    if (activeIndex < 0) return;
    if (activeIndex >= start && activeIndex < start + STAMP_ROWS) return;
    setStart(Math.floor(activeIndex / STAMP_ROWS) * STAMP_ROWS);
  }, [activeIndex, start]);

  return (
    <section className="taste-stamps" aria-label="Application history">
      <img className="taste-stamps-paper" src={stampPaper} alt="" />
      <h2>APPLICATION HISTORY</h2>
      {items.length === 0 ? (
        <p className="taste-stamps-empty">
          Applications you send will be stamped here.
        </p>
      ) : (
        <ol>
          {shown.map((item, index) => (
            <li
              key={item.id}
              data-first={start + index === 0 || undefined}
              data-active={item.id === active || undefined}
            >
              <button
                type="button"
                className="taste-stamps-open"
                aria-label={`Open ${item.roleTitle} at ${item.companyName}`}
                onClick={() => onOpen(start + index)}
              />
              <span
                className="taste-stamps-badge"
                style={{ background: colourFor(item.companyName) }}
                aria-hidden="true"
              >
                {item.companyName.trim().charAt(0).toUpperCase()}
              </span>
              <span className="taste-stamps-company">{item.companyName}</span>
              <time dateTime={sentAt(item).toISOString()}>
                {stampTime(sentAt(item), now)}
              </time>
            </li>
          ))}
        </ol>
      )}
      {items.length > STAMP_ROWS && (
        <div className="taste-stamps-controls">
          <button
            type="button"
            aria-label="Newer applications"
            disabled={start === 0}
            onClick={() => setStart(Math.max(0, start - STAMP_ROWS))}
          >
            <ChevronUp aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Older applications"
            disabled={start + STAMP_ROWS >= items.length}
            onClick={() => setStart(start + STAMP_ROWS)}
          >
            <ChevronDown aria-hidden="true" />
          </button>
        </div>
      )}
    </section>
  );
}

function Files({ count, onOpen }: { count: number; onOpen: () => void }) {
  return (
    <button type="button" className="taste-files" onClick={onOpen}>
      <img className="taste-files-back" src={folderBackSheet} alt="" />
      <img className="taste-files-front" src={folderFrontSheet} alt="" />
      <img className="taste-files-face" src={folderFace} alt="" />
      <img className="taste-files-fold" src={folderFold} alt="" />
      <span className="taste-files-emoji" aria-hidden="true">
        🫛
      </span>
      <span className="taste-files-title">Your files</span>
      <span className="taste-files-count">
        {count} file{count === 1 ? '' : 's'}
      </span>
      <img className="taste-files-box" src={box} alt="" />
    </button>
  );
}

/** Today's pop-culture pep talk; click it for another. */
function GardenQuote({ now }: { now: Date }) {
  const [index, setIndex] = useState(() => quoteOfTheDay(now));
  const quote = QUOTES[index];

  return (
    <button
      type="button"
      className="taste-garden-quote"
      title="Another one"
      onClick={() => setIndex((index + 1) % QUOTES.length)}
    >
      <q key={index}>{quote.text}</q>
      <cite>{[quote.by, quote.from].filter(Boolean).join(', ')}</cite>
    </button>
  );
}

/** Three rows of full-size stickers (plus room for the X). */
const MAX_SKILLS_HEIGHT = 14 + 3 * 81.2 + 2 * 8 + 2;
const MIN_SKILL_SCALE = 0.4;

/** How long a removed skill takes to crumple away. */
const CRINKLE_MS = 450;

/**
 * Skill stickers along the bottom. Hovering one shows an X that crumples
 * it away; + turns into an empty white sticker to type a new skill into.
 */
function Skills({
  skills,
  onChanged,
}: {
  skills: string[];
  onChanged: () => Promise<void>;
}) {
  const [shown, setShown] = useState(skills);
  const [leaving, setLeaving] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => setShown(skills), [skills]);

  // At most three rows: past that, every sticker shrinks until they fit.
  const list = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    const element = list.current;
    if (!element) return;
    let scale = 1;
    element.style.setProperty('--skill-scale', '1');
    while (
      element.scrollHeight > MAX_SKILLS_HEIGHT &&
      scale > MIN_SKILL_SCALE
    ) {
      scale = Math.round((scale - 0.05) * 100) / 100;
      element.style.setProperty('--skill-scale', String(scale));
    }
  }, [shown, adding]);

  const save = async (names: string[]) => {
    setProblem(null);
    try {
      await replaceConfirmedSkills(names);
      await onChanged();
    } catch {
      setProblem('That didn’t save. Try again?');
      setShown(skills);
    }
  };

  const remove = (skill: string) => {
    setLeaving(skill);
    window.setTimeout(() => {
      const names = shown.filter((name) => name !== skill);
      setShown(names);
      setLeaving(null);
      void save(names);
    }, CRINKLE_MS);
  };

  const add = (text: string) => {
    const name = text.trim();
    setAdding(false);
    if (!name) return;
    if (shown.some((skill) => skill.toLowerCase() === name.toLowerCase()))
      return;
    const names = [...shown, name];
    setShown(names);
    void save(names);
  };

  return (
    <ul ref={list} className="taste-skills" aria-label="Your skills">
      {shown.map((skill, index) => {
        const icon = STICKER_ICONS[index % STICKER_ICONS.length];
        return (
          <li key={skill} data-leaving={leaving === skill || undefined}>
            {icon && <img src={icon} alt="" />}
            {skill.toUpperCase()}
            <button
              type="button"
              className="taste-skills-remove"
              aria-label={`Remove ${skill}`}
              onClick={() => remove(skill)}
            >
              <X aria-hidden="true" />
            </button>
          </li>
        );
      })}
      {adding ? (
        <li className="taste-skills-new">
          <input
            aria-label="New skill"
            maxLength={60}
            autoFocus
            onKeyDown={(event) => {
              if (event.key === 'Enter') add(event.currentTarget.value);
              if (event.key === 'Escape') setAdding(false);
            }}
            onBlur={(event) => add(event.currentTarget.value)}
          />
        </li>
      ) : (
        <li className="taste-skills-square">
          <button
            type="button"
            aria-label="Add a skill"
            onClick={() => setAdding(true)}
          >
            +
          </button>
        </li>
      )}
      {problem && (
        <li className="taste-skills-problem" role="alert">
          {problem}
        </li>
      )}
    </ul>
  );
}

/** Profile: this month's progress, the ID card, targets and history. */
export function Profile({
  celebrate = false,
  onCelebrated,
  onPractiseInterview,
}: {
  /** Just finished for the day: throw a little party. */
  celebrate?: boolean;
  onCelebrated?: () => void;
  /** Opens interview practice, from an application's dialog. */
  onPractiseInterview?: () => void;
} = {}) {
  const { data, failed, reload } = useProfileData();
  const [now, setNow] = useState(() => new Date());
  const [filesOpen, setFilesOpen] = useState(false);
  const [finding, setFinding] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // The applications as history listed them when one was opened, so one
  // moved back to Ready stays in reach of the arrows.
  const [viewing, setViewing] = useState<{
    ids: string[];
    index: number;
  } | null>(null);

  // Keep "12 MIN AGO" honest while the page stays open.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const sent = useMemo(
    () => (data ? sentThisMonth(data.applications, now) : 0),
    [data, now],
  );

  // Kopi asks about skills you might have, then jobs and projects your CV
  // says little about; she waits while a window is open.
  useKopi(
    'profile',
    data && !failed
      ? {
          page: 'profile',
          topic: 'profile',
          skills: pool().filter(
            (skill) =>
              !data.skills.some(
                (mine) => mine.toLowerCase() === skill.toLowerCase(),
              ),
          ),
          asksAboutEntries: true,
          // The application dialog asks her itself.
          hidden: celebrate || filesOpen || finding || settingsOpen,
          onLearned: () => void reload(),
        }
      : null,
  );

  return (
    <Stage
      label="Profile"
      docked={
        // The skills sit above the page: out of the way of an open window.
        data && !failed && !filesOpen && !viewing ? (
          <div className="taste-skills-dock">
            <Skills skills={data.skills} onChanged={reload} />
          </div>
        ) : undefined
      }
    >
      {failed ? (
        <div className="taste-profile-problem" role="alert">
          <p>Your profile couldn’t be loaded.</p>
          <button type="button" onClick={() => void reload()}>
            Try again
          </button>
        </div>
      ) : !data ? (
        <p className="taste-profile-problem" role="status">
          Loading your profile…
        </p>
      ) : (
        <div className="taste-profile">
          <RoutineTimer sent={sent} now={now} />
          <Garden data={data} now={now} />
          <IdCard
            data={data}
            now={now}
            onSettings={() => setSettingsOpen(true)}
          />
          <Targets
            data={data}
            onAdded={reload}
            onSettings={() => setFinding(true)}
          />
          <StampLog
            data={data}
            now={now}
            active={viewing ? viewing.ids[viewing.index] : null}
            onOpen={(index) =>
              setViewing({
                ids: data.applications.map((item) => item.id),
                index,
              })
            }
          />
          <Files count={data.fileCount} onOpen={() => setFilesOpen(true)} />
          {viewing && (
            <ApplicationDialog
              ids={viewing.ids}
              index={viewing.index}
              onIndex={(index) => setViewing({ ...viewing, index })}
              onClose={() => setViewing(null)}
              onChanged={() => void reload()}
              later={
                onPractiseInterview
                  ? {
                      practiseInterview: () => {
                        setViewing(null);
                        onPractiseInterview();
                      },
                    }
                  : undefined
              }
            />
          )}
          {celebrate && <Celebration onDone={() => onCelebrated?.()} />}
          {finding && (
            <SearchWindow
              onClose={() => setFinding(false)}
              onSearched={() => {
                setFinding(false);
                void aimSearch({})
                  .then((id) => (id ? startSearch(id) : undefined))
                  .catch(() => undefined);
              }}
            />
          )}
          {filesOpen && (
            <FilesWindow
              onClose={() => setFilesOpen(false)}
              onChanged={() => void reload()}
            />
          )}
          {settingsOpen && (
            <SettingsWindow onClose={() => setSettingsOpen(false)} />
          )}
        </div>
      )}
    </Stage>
  );
}
