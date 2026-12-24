import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoDataDir = resolve(__dirname, '../../data');
const webPublicDataDir = resolve(__dirname, '../public/data');
const webSrcDataDir = resolve(__dirname, '../src/data');

mkdirSync(webPublicDataDir, { recursive: true });
mkdirSync(webSrcDataDir, { recursive: true });

const copyItem = (srcRelative, destRoot, optional = false) => {
  const src = resolve(repoDataDir, srcRelative);
  const dest = resolve(destRoot, srcRelative);
  if (!existsSync(src)) {
    if (optional) return;
    throw new Error(`Expected repository data artifact missing: ${src}`);
  }
  rmSync(dest, { recursive: true, force: true });
  cpSync(src, dest, { recursive: true });
};

copyItem('aoi_registry_starter.geojson', webPublicDataDir);
copyItem('evidence_packets', webPublicDataDir);
copyItem('sample_chips', webPublicDataDir);
copyItem('timeseries_chips', webPublicDataDir, true);
copyItem('map_layers', webPublicDataDir, true);
copyItem('evidence_packets/index.json', webSrcDataDir);

console.log('Synced repository data/ artifacts (packets, chips, 7-year timeseries, spatial layers) into web/public/data/');
