import { Check } from 'lucide-react';
import React, { useEffect, useRef } from 'react';
import { Popover } from './Popover';
import { STATUS_LABEL, TRACKER_STATUSES, type TrackerStatus } from './status';
import './tracker.css';

/**
 * A status as a coloured pill. With `onOpen` it's a button that opens the
 * status menu; without, it only shows where things are.
 */
export function StatusPill({
  status,
  detail,
  onOpen,
  open = false,
  busy = false,
  label,
}: {
  status: TrackerStatus;
  /** Extra words after the status, e.g. "3 days ago". */
  detail?: string | null;
  onOpen?: (anchor: HTMLElement) => void;
  open?: boolean;
  busy?: boolean;
  /** What the pill is for, read out with the status. */
  label?: string;
}) {
  const text = detail
    ? `${STATUS_LABEL[status]} · ${detail}`
    : STATUS_LABEL[status];

  if (!onOpen)
    return (
      <span className="taste-pill" data-status={status}>
        {text}
      </span>
    );

  return (
    <button
      type="button"
      className="taste-pill"
      data-status={status}
      data-busy={busy || undefined}
      aria-haspopup="menu"
      aria-expanded={open}
      aria-label={label ? `${label}: ${text}. Change status` : undefined}
      disabled={busy}
      onClick={(event) => onOpen(event.currentTarget)}
    >
      {text}
    </button>
  );
}

/** "Where's it at?": the seven statuses, the current one ticked. */
export function StatusMenu({
  anchor,
  within,
  current,
  onPick,
  onClose,
}: {
  anchor: HTMLElement;
  within: HTMLElement;
  current: TrackerStatus;
  onPick: (status: TrackerStatus) => void;
  onClose: () => void;
}) {
  const ticked = useRef<HTMLButtonElement>(null);

  useEffect(() => ticked.current?.focus(), []);

  return (
    <Popover
      anchor={anchor}
      within={within}
      label="Where’s it at?"
      className="taste-status-menu"
      onClose={onClose}
    >
      <p aria-hidden="true">WHERE’S IT AT?</p>
      {TRACKER_STATUSES.map((status) => (
        <button
          key={status}
          ref={status === current ? ticked : undefined}
          type="button"
          role="menuitemradio"
          aria-checked={status === current}
          data-status={status}
          onClick={() => onPick(status)}
        >
          <span className="taste-status-dot" aria-hidden="true" />
          {STATUS_LABEL[status]}
          {status === current && <Check aria-hidden="true" />}
        </button>
      ))}
    </Popover>
  );
}
