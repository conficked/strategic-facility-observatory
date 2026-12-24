import maplibregl from 'maplibre-gl';

/**
 * Timeline imagery tiles go through a small custom protocol so a year change can never be undone by a
 * slow tile from the previous year.
 *
 * Why: RasterTileSource.setTiles() reloads every visible tile, but a tile that is still in flight for the
 * old year is not aborted. Whichever HTTP response lands last wins, so on a real network a quick drag can
 * leave most of the globe on an older year even though the source now points at the new one.
 *
 * How: each tile URL carries the real template it was requested for. When the response arrives, the
 * handler checks it against the current template; if the user has moved on, it fetches the current year
 * instead. Every tile that finishes therefore shows the year on the slider.
 */
const PROTOCOL = 'sfoimagery';
let currentTemplate = '';
let registered = false;

function ensureRegistered() {
  if (registered) return;
  registered = true;
  maplibregl.addProtocol(PROTOCOL, async (params, abortController) => {
    const u = new URL(params.url.replace(`${PROTOCOL}://`, 'http://x/'));
    const [z, y, x] = u.pathname.split('/').filter(Boolean).slice(-3);
    let template = u.searchParams.get('src') ?? currentTemplate;
    // Keep going until the response matches the year on the slider. Each pass is one round trip, and the
    // loop ends as soon as the user stops moving the slider.
    for (let pass = 0; ; pass++) {
      const real = template.replace('{z}', z).replace('{y}', y).replace('{x}', x);
      let res: Response | null = null;
      try {
        res = await fetch(real, { signal: abortController.signal });
      } catch (err) {
        if (abortController.signal.aborted) throw err; // MapLibre cancelled the tile: let it handle that
      }
      if (currentTemplate && template !== currentTemplate && pass < 50) {
        template = currentTemplate; // the slider moved while this tile was in flight
        continue;
      }
      if (!res || !res.ok) {
        // A failed tile must still get a texture: MapLibre marks reloaded failed tiles as renderable, and
        // drawing one without a texture throws inside the render loop and freezes the frame.
        return { data: await transparentTile() };
      }
      return {
        data: await res.arrayBuffer(),
        cacheControl: res.headers.get('Cache-Control'),
        expires: res.headers.get('Expires'),
      };
    }
  });
}

let transparent: Promise<ArrayBuffer> | null = null;
function transparentTile(): Promise<ArrayBuffer> {
  if (!transparent) {
    // 1x1 fully transparent PNG
    const b64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    transparent = Promise.resolve(bytes.buffer);
  }
  return transparent;
}

/** Tile URL list for the 'wayback-imagery' raster source, and marks `template` as the current year. */
export function imageryTiles(template: string): string[] {
  ensureRegistered();
  currentTemplate = template;
  return [`${PROTOCOL}://tile/{z}/{y}/{x}?src=${encodeURIComponent(template)}`];
}
