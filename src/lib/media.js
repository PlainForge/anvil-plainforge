import { useEffect, useState } from 'react';
import { callables, MEDIA_ENDPOINT } from '../firebase';
import { driveFileId } from './drive';

/*
 * Streaming tokens for content items, fetched in batches from the `mediaTokens` function and
 * cached per item. A token is reused while it is valid and the item's Drive link is unchanged.
 */

const cache = new Map(); // `${projectId}/${itemId}` -> { token, link, exp } | { failed: true, link, at }
const listeners = new Set();
const queue = new Map(); // projectId -> Map(itemId -> driveLink)
let flushTimer = null;
const RETRY_FAILED_MS = 60_000;

const notify = () => listeners.forEach((fn) => fn());
const keyOf = (projectId, itemId) => `${projectId}/${itemId}`;

/** The usable cache entry for this item (valid token or a recent failure), else null. */
function lookup(projectId, item) {
  const entry = cache.get(keyOf(projectId, item.id));
  if (!entry || entry.link !== item.driveLink) return null;
  if (entry.failed) return Date.now() - entry.at < RETRY_FAILED_MS ? entry : null;
  return entry.exp - 60 > Date.now() / 1000 ? entry : null;
}

async function flush() {
  flushTimer = null;
  const batches = [...queue.entries()];
  queue.clear();
  await Promise.all(
    batches.map(async ([projectId, links]) => {
      const itemIds = [...links.keys()];
      let tokens = {};
      try {
        tokens = (await callables.mediaTokens({ projectId, itemIds })).data.tokens || {};
      } catch (err) {
        console.warn('mediaTokens failed', err);
      }
      for (const id of itemIds) {
        const entry = tokens[id];
        cache.set(keyOf(projectId, id), entry ? { ...entry, link: links.get(id) } : { failed: true, link: links.get(id), at: Date.now() });
      }
    }),
  );
  notify();
}

function request(projectId, item) {
  if (!queue.has(projectId)) queue.set(projectId, new Map());
  queue.get(projectId).set(item.id, item.driveLink);
  if (!flushTimer) flushTimer = setTimeout(flush, 30);
}

/**
 * Returns `{ token, failed }` for a content item; `token` is null while loading.
 * Pass `enabled = false` to skip fetching (e.g. until a direct thumbnail has failed).
 */
export function useMediaToken(projectId, item, enabled = true) {
  const [, force] = useState(0);
  const hasFile = !!driveFileId(item?.driveLink);
  const active = enabled && hasFile && !!projectId && !!item?.id;

  useEffect(() => {
    if (!active) return undefined;
    const fn = () => force((n) => n + 1);
    listeners.add(fn);
    if (!lookup(projectId, item)) request(projectId, item);
    return () => listeners.delete(fn);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, projectId, item?.id, item?.driveLink]);

  if (!active) return { token: null, failed: enabled && !hasFile };
  const entry = lookup(projectId, item);
  return { token: entry?.token || null, failed: !!entry?.failed };
}

export function mediaUrl(token, variant = 'file', width) {
  const params = new URLSearchParams({ t: token });
  if (variant === 'thumb') {
    params.set('v', 'thumb');
    if (width) params.set('w', String(width));
  }
  return `${MEDIA_ENDPOINT}?${params}`;
}
