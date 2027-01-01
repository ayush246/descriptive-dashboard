import { LiveSource } from '../live';
import { bitcoin } from './bitcoin';
import { bluesky } from './bluesky';
import { crypto } from './crypto';
import { SNAPSHOT_SOURCES } from './snapshots';
import { transit } from './transit';
import { wikipedia } from './wikipedia';

export const LIVE_SOURCES: LiveSource[] = [crypto, bluesky, wikipedia, transit, bitcoin];
export { SNAPSHOT_SOURCES };

export const findSource = (id: string | undefined) =>
  [...LIVE_SOURCES, ...SNAPSHOT_SOURCES].find((s) => s.id === id);
