import { LiveEvent, LiveSource, MINUTE, SECOND, measure, watchdog } from '../live';

// ---- Wikimedia: every change to every wiki, as server-sent events. No key. ----

const WIKIS: Record<string, string> = {
  'www.wikidata.org': 'Wikidata',
  'commons.wikimedia.org': 'Commons',
  'en.wikipedia.org': 'English',
  'de.wikipedia.org': 'German',
  'fr.wikipedia.org': 'French',
  'es.wikipedia.org': 'Spanish',
  'ja.wikipedia.org': 'Japanese',
};
const SITES = [...Object.values(WIKIS), 'Other wikis'];
const HOSTS = Object.keys(WIKIS);
const KINDS = ['edit', 'new', 'categorize', 'log'];

interface WikiChange {
  meta: { id: string; dt: string; domain: string };
  type: string;
  bot: boolean;
  server_name: string;
  length?: { old?: number; new?: number };
}

/** Null for test messages and rare kinds. Editors' names are in the feed and are never kept. */
export function wikiEvent(change: WikiChange): LiveEvent | null {
  const kind = KINDS.indexOf(change.type);
  if (kind < 0 || change.meta.domain === 'canary') return null;
  const site = HOSTS.indexOf(change.server_name);
  const size = change.length ? Math.abs((change.length.new ?? 0) - (change.length.old ?? 0)) : NaN;
  return {
    id: change.meta.id,
    time: Date.parse(change.meta.dt),
    codes: [site < 0 ? SITES.length - 1 : site, kind, change.bot ? 1 : 0],
    values: [1, change.bot ? 1 : 0, size],
  };
}

export const wikipedia: LiveSource = {
  id: 'live-wiki',
  name: 'Wikipedia edits',
  topic: 'Knowledge',
  credit: { text: 'Wikimedia EventStreams', url: 'https://stream.wikimedia.org' },
  history: 3 * MINUTE,
  preset: '1m',
  categories: [
    { name: 'site', label: 'Wiki', dict: SITES },
    {
      name: 'kind',
      label: 'Kind of change',
      dict: ['Edit', 'New page', 'Category change', 'Log entry'],
    },
    { name: 'editor', label: 'Editor', dict: ['People', 'Bots'] },
  ],
  numbers: [
    { name: 'changes', label: 'Activity', unit: '' },
    { name: 'bots', label: 'Changes by bots', unit: '' },
    { name: 'bytes', label: 'Bytes changed', unit: '' },
  ],
  charts: [
    { type: 'stacked', measure: 'changes', split: 'kind' },
    { type: 'bar', measure: 'bot-share', by: 'site' },
    { type: 'drivers', measure: 'changes', by: 'site' },
    { type: 'line', measure: 'bot-share' },
    { type: 'heatmap', measure: 'changes', by: 'site', split: 'kind' },
    { type: 'table', measure: 'bytes', by: 'site' },
  ],
  measures: [
    measure('changes', 'Activity', 'sum', '', 'up', 'changes'),
    measure('bot-share', 'Bot share', 'ratio', '%', 'neutral', 'bots', 'changes'),
    measure('bytes', 'Bytes changed', 'sum', '', 'neutral', 'bytes'),
    measure('bytes-each', 'Bytes per change', 'avg', '', 'neutral', 'bytes'),
  ],
  connect(since, sink) {
    let caughtUp = false;
    const url = `https://stream.wikimedia.org/v2/stream/recentchange?since=${new Date(since).toISOString()}`;
    const stream = new EventSource(url);
    const stop = () => {
      watch.stop();
      stream.close();
    };
    // Reconnecting is left to LiveFeed, because the browser would ask for the same history again.
    const fail = () => {
      stop();
      sink.lost();
    };
    const watch = watchdog(15 * SECOND, fail);
    stream.onerror = fail;
    stream.onmessage = (message) => {
      watch.seen();
      const event = wikiEvent(JSON.parse(message.data as string) as WikiChange);
      if (!event) return;
      sink.push(event);
      if (!caughtUp && event.time > Date.now() - 5 * SECOND) {
        caughtUp = true;
        sink.ready(since);
      }
    };
    return stop;
  },
};
