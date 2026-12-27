import React, {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { SkillChat } from '../skills/SkillChat';
import { Stage } from '../Stage';
import { rescoreApplications } from '../tracker/rescoreApplications';
import './GlobalKopi.css';

/** The Taste pages Kopi can be on. */
export type KopiPage = 'discovery' | 'profile';

/**
 * What a page would like Kopi to ask. She's one character above every
 * page: a new topic changes what she asks next, never the question she's
 * in the middle of.
 */
export type KopiRequest = {
  /** The page it's from: only the open page's request counts... */
  page: KopiPage;
  /** ...unless it follows you everywhere (a CV being written). */
  everywhere?: boolean;
  /** A new topic starts a fresh `limit` and `eager` run. */
  topic: string;
  skills: string[];
  roleTitle?: string | null;
  cvFor?: string | null;
  eager?: boolean;
  limit?: number;
  asksAboutEntries?: boolean;
  /** Stood beside the role card rather than in the corner. */
  beside?: boolean;
  /** A window is open over her: she waits out of sight, mid-chat. */
  hidden?: boolean;
  /** Over the page's own request (a window she talks about). */
  priority?: number;
  onLearned?: (skill: string) => void;
  onFinished?: () => void;
};

type Requests = Map<string, KopiRequest>;

type KopiRegistry = {
  set: (source: string, request: KopiRequest | null) => void;
};

const KopiContext = createContext<KopiRegistry | null>(null);

/** The data in a request (not its callbacks), to tell when it changed. */
function requestKey(request: KopiRequest | null): string {
  if (!request) return '';
  const { onLearned: _learned, onFinished: _finished, ...data } = request;
  return JSON.stringify(data);
}

/**
 * Asks Kopi to talk about something while this component is on screen.
 * `source` names the asker on its page ("deck", "followUp"); null
 * withdraws the request.
 */
export function useKopi(source: string, request: KopiRequest | null) {
  const registry = useContext(KopiContext);

  // Every render: the registry re-renders Kopi only when the request's
  // data changed, and keeps its newest callbacks either way.
  useEffect(() => {
    registry?.set(source, request);
  });

  useEffect(() => () => registry?.set(source, null), [registry, source]);
}

/**
 * Who she listens to: whatever follows you everywhere first, then the
 * open page's, highest priority first (a window she's talking about).
 */
function chosen(requests: Requests, page: KopiPage): KopiRequest | null {
  const all = [...requests.values()];
  const onPage = all
    .filter((request) => request.page === page)
    .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
  return all.find((request) => request.everywhere) ?? onPage[0] ?? null;
}

/**
 * The one Kopi, drawn over every Taste page at stage scale. She stays put
 * across scrolling, Generate CV and switching pages; with nothing to ask
 * on a page she finishes her question there and then hops off.
 */
export function KopiProvider({
  page,
  away = false,
  children,
}: {
  page: KopiPage;
  /** Something covers every page (the welcome card): she waits. */
  away?: boolean;
  children: React.ReactNode;
}) {
  const [requests, setRequests] = useState<Requests>(() => new Map());
  // The latest callbacks for each source, without re-rendering.
  const live = useRef<Requests>(new Map());

  const registry = useMemo<KopiRegistry>(
    () => ({
      set: (source, request) => {
        const before = live.current.get(source) ?? null;
        if (request) live.current.set(source, request);
        else live.current.delete(source);
        if (requestKey(before) === requestKey(request)) return;

        setRequests(new Map(live.current));
      },
    }),
    [],
  );

  const current = chosen(requests, page);
  // Once she's been asked anything, she stays: a page with nothing to ask
  // hides her rather than ending the chat she's in.
  const last = useRef<KopiRequest | null>(null);
  if (current) last.current = current;
  const shown = current ?? last.current;
  // A window on the open page hides her, whoever she's talking for.
  const covered = [...requests.values()].some(
    (request) => request.page === page && request.hidden,
  );
  const hidden = away || !current || covered;

  // Her answers go to whoever asked about this topic, as it is now.
  const asker = () =>
    [...live.current.values()].find(
      (request) => request.topic === shown?.topic,
    );

  return (
    <KopiContext.Provider value={registry}>
      {children}
      {shown && (
        <div
          className="taste-kopi-layer"
          data-hidden={hidden || undefined}
          inert={hidden || undefined}
        >
          <Stage label="Kopi">
            <SkillChat
              topic={shown.topic}
              skills={current ? shown.skills : []}
              roleTitle={shown.roleTitle ?? null}
              cvFor={shown.cvFor ?? null}
              eager={shown.eager}
              limit={shown.limit}
              asksAboutEntries={shown.asksAboutEntries}
              className={shown.beside ? 'taste-chat-beside' : undefined}
              onLearned={(skill) => {
                asker()?.onLearned?.(skill);
                // What she learned counts for every role you've applied to.
                void rescoreApplications();
              }}
              onFinished={() => asker()?.onFinished?.()}
            />
          </Stage>
        </div>
      )}
    </KopiContext.Provider>
  );
}
