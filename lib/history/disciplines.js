/**
 * The discipline of every challenge the public catalog lists under its top disciplines.
 *
 * The star map of an account's participation places each challenge in the sector of its discipline,
 * and the attempt rows carry no discipline, so the catalog supplies it: `/challenges/facets` names the
 * top discipline keys, and one anonymous `/challenges?discipline=<key>` read per key lists its
 * challenges (at most LIST_PAGE_LIMIT pages of the list's largest page). The result is one index,
 * `byId`, from challenge id to the card facts a star needs (discipline, origin, difficulty, tags,
 * title), plus the per-discipline counts the facets reported and how many of them the list read.
 * A discipline whose list is longer than the page limit, or whose read fails, is marked `incomplete`
 * and contributes what it read; a facets read that fails is an error, because there would be nothing
 * to index by. The index is public and cached per client for INDEX_TTL_MS.
 */

import { CHALLENGE_PAGE_SIZE_MAX } from '../api.js';
import { disciplineFacets } from '../catalog.js';

const INDEX_TTL_MS = 10 * 60_000;
// Pages of CHALLENGE_PAGE_SIZE_MAX read per discipline before the discipline reports incomplete.
const LIST_PAGE_LIMIT = 6;
// Disciplines beyond the facets' top list, read in facets order so a star in a smaller field still lands.
const OTHER_KEYS_LIMIT = 8;
// Tags kept per challenge: enough to describe a star, not enough to bloat the index.
const TAG_LIMIT = 6;

const textValue = (value) => (typeof value === 'string' && value.trim() ? value.trim() : undefined);
const defined = (value) => Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined));
const caches = new WeakMap();

/** One catalog card reduced to the facts a star shows. */
export function disciplineCard(card) {
  if (!card || typeof card !== 'object') return undefined;
  const id = textValue(card.id);
  if (!id) return undefined;
  const tags = Array.isArray(card.tags) ? card.tags.map((tag) => textValue(typeof tag === 'string' ? tag : tag?.name)).filter(Boolean).slice(0, TAG_LIMIT) : [];
  return defined({ discipline: textValue(card.discipline), origin: textValue(card.origin),
    ...(Number.isFinite(card.difficulty) ? { difficulty: card.difficulty } : {}),
    ...(tags.length ? { tags } : {}), ...(card.hasContent === true ? { hasContent: true } : {}),
    title: textValue(card.title), titleZh: textValue(card.titleZh) });
}

/**
 * The index from a facets read and the pages read per discipline: `pages` maps a discipline key to the
 * arrays of normalized cards its list pages returned, in page order. A challenge several disciplines
 * list keeps the first discipline that lists it.
 */
export function disciplineIndex({ facets, pages = {}, incomplete = [] } = {}) {
  const byId = new Map();
  const disciplines = facets.map(({ key, count }) => {
    const cards = (Array.isArray(pages?.[key]) ? pages[key] : []).flat();
    let listed = 0;
    for (const card of cards) {
      const entry = disciplineCard(card);
      if (!entry) continue;
      listed += 1;
      if (!byId.has(card.id.trim())) byId.set(card.id.trim(), { ...entry, discipline: entry.discipline || key });
    }
    return defined({ key, ...(Number.isInteger(count) ? { count } : {}), listed,
      ...(incomplete.includes(key) ? { incomplete: true } : {}) });
  });
  return { byId: Object.fromEntries(byId), disciplines };
}

/** Reads the whole index for `client`, from the cache while it is fresh. */
export async function challengeDisciplinesFor(client, exec = {}) {
  const cached = caches.get(client);
  if (cached && Date.now() - cached.at < INDEX_TTL_MS && !exec.refresh) return cached.value;
  const raw = await client.getChallengeFacets({ signal: exec.signal });
  const facets = disciplineFacets(raw);
  const top = facets.top.map(({ key, count }) => ({ key, count }));
  const keys = [...top, ...facets.otherKeys.filter((key) => !top.some((item) => item.key === key)).slice(0, OTHER_KEYS_LIMIT).map((key) => ({ key }))];
  const pages = {};
  const incomplete = [];
  await Promise.all(keys.map(async ({ key }) => {
    pages[key] = [];
    try {
      for (let page = 1; page <= LIST_PAGE_LIMIT; page += 1) {
        const result = await client.listChallenges({ discipline: key, perPage: CHALLENGE_PAGE_SIZE_MAX, page }, { signal: exec.signal, token: '' });
        pages[key].push(result.items);
        // A short page ends the list even when the platform left `has_more` out.
        if (!result.items.length || (result.hasMore !== true && result.items.length < CHALLENGE_PAGE_SIZE_MAX)) return;
      }
      incomplete.push(key);
    } catch (error) {
      if (exec.signal?.aborted || error?.code === 'cancelled') throw error;
      incomplete.push(key);
    }
  }));
  const value = disciplineIndex({ facets: keys, pages, incomplete });
  caches.set(client, { at: Date.now(), value });
  return value;
}
