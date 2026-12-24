# e2e: Wayback timeline check

Proves the timeline slider changes the imagery drawn on the 3D globe, not just the date badge.
All network is mocked (stand-in tiles, one flat colour per release), so it runs offline and the
on-screen release can be read back from the canvas.

```bash
cd web
VITE_E2E_HOOKS=1 npm run build        # exposes window.__SFO_MAP__ for the harness only
cd e2e && npm install && npx playwright install chromium
npm run wayback                        # or: node wayback-swap.mjs --dist ../dist --out out --chrome /path/to/chrome
```

Options: `--scenarios annual,local,terrain`, `--latency 450` (ms per tile, jittered), `--step-ms 110`
(slider step interval while scrubbing). Results go to `out/<label>_results.json`; every stop writes
`_map.png` (map canvas only) and `_page.png` (full workstation).

A stop passes when the release shown on most of the visible map matches the release on the slider.
A plain pixel diff is not enough: the old code changed pixels on every scrub, just to the wrong year.
