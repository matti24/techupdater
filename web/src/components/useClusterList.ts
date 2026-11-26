import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import type { ClusterItem } from '../types';
import { useApp } from '../App';

/** Shared list behaviour: optimistic read/bookmark state, keyboard cursor registration. */
export function useClusterList(items: ClusterItem[]) {
  const { patches, applyPatch, registerList, openId } = useApp();
  const [cursor, setCursor] = useState<number | null>(null);
  const merged = useMemo(
    () =>
      items.map((i) => {
        const p = patches.get(i.id);
        if (!p) return i;
        return { ...i, ...(p.read !== undefined ? { read: p.read, changedSinceRead: false } : {}), ...(p.bookmarked !== undefined ? { bookmarked: p.bookmarked } : {}) };
      }),
    [items, patches],
  );

  const bookmark = useCallback(
    async (id: number, on?: boolean) => {
      const cur = merged.find((m) => m.id === id);
      const next = on ?? !cur?.bookmarked;
      applyPatch({ id, bookmarked: next });
      await api.post(`/api/clusters/${id}/bookmark`, { on: next });
    },
    [merged, applyPatch],
  );
  const toggleRead = useCallback(
    async (id: number) => {
      const cur = merged.find((m) => m.id === id);
      const next = !(cur?.read && !cur.changedSinceRead);
      applyPatch({ id, read: next });
      await api.post(`/api/clusters/${id}/read`, { read: next });
    },
    [merged, applyPatch],
  );

  useEffect(() => {
    if (openId) setCursor(openId);
  }, [openId]);

  useEffect(() => {
    registerList({ ids: merged.map((m) => m.id), cursor, setCursor, onBookmark: (id) => bookmark(id), onToggleRead: toggleRead });
    return () => registerList(null);
  }, [merged, cursor, bookmark, toggleRead, registerList]);

  return { items: merged, cursor, setCursor, bookmark, toggleRead };
}
