import { useCallback, useEffect, useState } from 'react';
import type { TailoredCv } from '../../../../shared/contracts';
import { listTailoredCvs, tailorCv } from '../../../api';

/** How often to check on CVs being written. */
const POLL_MS = 2000;

/**
 * The CVs tailored to roles, kept fresh while any are being written in the
 * background. `start` writes (or rewrites) the CV for a role.
 */
export function useTailoredCvs() {
  const [items, setItems] = useState<TailoredCv[]>([]);

  const refresh = useCallback(async () => {
    try {
      setItems(await listTailoredCvs());
    } catch {
      // Keep what we last saw; the next check may work.
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const writing = items.some((item) => item.status === 'writing');
  useEffect(() => {
    if (!writing) return;
    const timer = window.setInterval(() => void refresh(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [writing, refresh]);

  const start = useCallback(async (opportunityId: string) => {
    const item = await tailorCv(opportunityId);
    setItems((known) => [
      item,
      ...known.filter((other) => other.opportunityId !== opportunityId),
    ]);
  }, []);

  const has = useCallback(
    (opportunityId: string) =>
      items.some((item) => item.opportunityId === opportunityId),
    [items],
  );

  return { items, writing, start, refresh, has };
}
