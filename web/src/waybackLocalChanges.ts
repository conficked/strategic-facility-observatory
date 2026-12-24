/**
 * Esri World Imagery Wayback: full release catalog and "releases with local changes" for one map tile.
 *
 * Follows the method of Esri's own Wayback app (@esri/wayback-core, Apache-2.0,
 * getWaybackItemsWithLocalChanges with onlyUseSizeToFilterDuplicates):
 *   GET {base}/tilemap/{release}/{level}/{row}/{col}
 *     -> { data: [1|0], select?: [releaseHoldingThisTile], size?: [bytes] }
 *   data[0] = 1: the tile exists; select[0] (or the queried release) is the newest release at or before
 *   the queried one that actually changed this tile. Walking back from the newest release, always asking
 *   for the release just older than select[0], visits exactly the releases that changed the tile.
 *   Neighbouring hits with the same byte size are treated as the same image and kept at the oldest.
 * To cut wall time, 8 walks start at evenly spaced releases and stop where they meet; the list is then
 * rebuilt from the newest release as if one walk had gone alone (missing answers are fetched).
 * No API key; both endpoints send Access-Control-Allow-Origin: *.
 */

export const WAYBACK_CONFIG_URL = 'https://s3-us-west-2.amazonaws.com/config.maptiles.arcgis.com/waybackconfig.json';
const TILEMAP_BASE = 'https://wayback.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tilemap';

export interface CatalogRelease {
  rid: string;
  date: string; // YYYY-MM-DD
  year: number;
  tileUrl: string; // {z}/{y}/{x} template
}

let catalogPromise: Promise<CatalogRelease[]> | null = null;

/** All Wayback releases, newest first. Rejects if the catalog can't be fetched. */
export function loadWaybackCatalog(): Promise<CatalogRelease[]> {
  if (!catalogPromise) {
    catalogPromise = fetch(WAYBACK_CONFIG_URL)
      .then((r) => {
        if (!r.ok) throw new Error(`waybackconfig ${r.status}`);
        return r.json() as Promise<Record<string, { itemTitle?: string; itemURL?: string }>>;
      })
      .then((cfg) => {
        const out: CatalogRelease[] = [];
        for (const [rid, item] of Object.entries(cfg)) {
          const m = /(\d{4})-(\d{2})-(\d{2})/.exec(item.itemTitle ?? '');
          if (!m || !item.itemURL) continue;
          out.push({
            rid,
            date: `${m[1]}-${m[2]}-${m[3]}`,
            year: Number(m[1]),
            tileUrl: item.itemURL.replace('{level}', '{z}').replace('{row}', '{y}').replace('{col}', '{x}'),
          });
        }
        out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
        if (!out.length) throw new Error('waybackconfig empty');
        return out;
      })
      .catch((err) => {
        catalogPromise = null; // allow a retry on the next call
        throw err;
      });
  }
  return catalogPromise;
}

export function lngLatToTile(lng: number, lat: number, z: number): { x: number; y: number } {
  const n = 2 ** z;
  const x = Math.floor(((lng + 180) / 360) * n);
  const r = (lat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n);
  return { x: Math.min(n - 1, Math.max(0, x)), y: Math.min(n - 1, Math.max(0, y)) };
}

interface TilemapAnswer {
  has: boolean;
  select: string;
  size: number;
}

const resultCache = new Map<string, string[]>();

/**
 * Release ids (oldest first) whose imagery changed at tile (z, x, y).
 * Results are cached per tile; pass an AbortSignal to drop a query when the view moves on.
 */
export async function releasesWithLocalChanges(
  catalog: CatalogRelease[],
  z: number,
  x: number,
  y: number,
  signal?: AbortSignal,
  chains = 8
): Promise<string[]> {
  const key = `${z}/${x}/${y}`;
  const cached = resultCache.get(key);
  if (cached) return cached;

  const index = new Map(catalog.map((r, i) => [r.rid, i]));
  const older = (rid: string): string | null => {
    const i = index.get(rid);
    return i === undefined || i + 1 >= catalog.length ? null : catalog[i + 1].rid;
  };
  const answers = new Map<string, TilemapAnswer>();
  const inflight = new Map<string, Promise<TilemapAnswer>>();

  const ask = (rid: string): Promise<TilemapAnswer> => {
    const done = answers.get(rid);
    if (done) return Promise.resolve(done);
    const pending = inflight.get(rid);
    if (pending) return pending;
    const p = fetch(`${TILEMAP_BASE}/${rid}/${z}/${y}/${x}`, { signal })
      .then((r) => (r.ok ? r.json() : { data: [0] }))
      .then((j: { data?: number[]; select?: Array<number | string>; size?: number[] }) => {
        const a: TilemapAnswer = {
          has: !!j.data?.[0],
          select: j.select?.[0] !== undefined ? String(j.select[0]) : rid,
          size: j.size?.[0] ?? 0,
        };
        answers.set(rid, a);
        inflight.delete(rid);
        return a;
      });
    inflight.set(rid, p);
    return p;
  };

  // Parallel walks from evenly spaced starting releases; each stops where another has been.
  const starts = new Set<string>();
  for (let c = 0; c < Math.min(chains, catalog.length); c++) starts.add(catalog[Math.floor((c * catalog.length) / chains)].rid);
  await Promise.all(
    [...starts].map(async (start) => {
      let rid: string | null = start;
      let first = true;
      while (rid && !signal?.aborted) {
        if (!first && (answers.has(rid) || inflight.has(rid) || starts.has(rid))) return;
        first = false;
        const a = await ask(rid);
        if (!a.has) return;
        rid = older(a.select);
      }
    })
  );

  // Rebuild the single-walk answer from the newest release.
  const hits: Array<{ rid: string; size: number }> = [];
  let rid: string | null = catalog[0].rid;
  const seen = new Set<string>();
  while (rid && !seen.has(rid)) {
    if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
    seen.add(rid);
    const a = await ask(rid);
    if (!a.has) break;
    hits.push({ rid: a.select, size: a.size });
    rid = older(a.select);
  }

  // hits are newest -> oldest. Same-size neighbours are one image, kept at the oldest (z > 11 only).
  const oldestFirst = hits.reverse();
  const out: string[] = [];
  let lastSize = -1;
  for (const h of oldestFirst) {
    if (z > 11 && h.size > 0 && h.size === lastSize) continue;
    out.push(h.rid);
    lastSize = h.size;
  }
  resultCache.set(key, out);
  return out;
}
