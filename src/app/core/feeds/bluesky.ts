import { LiveEvent, LiveSource, MINUTE, SECOND, measure, watchdog } from '../live';

// Bluesky Jetstream: every new public post, over a WebSocket. No key.

const LANGUAGES: Record<string, string> = {
  en: 'English',
  ja: 'Japanese',
  pt: 'Portuguese',
  de: 'German',
  es: 'Spanish',
  fr: 'French',
  ko: 'Korean',
};
const CODES = Object.keys(LANGUAGES);
const MEDIA = ['Text only', 'Pictures', 'Video', 'Link'];

interface Post {
  time_us: number;
  kind: string;
  did: string;
  commit?: {
    operation: string;
    rkey: string;
    record?: { text?: string; langs?: string[]; reply?: unknown; embed?: Embed };
  };
}
interface Embed {
  $type: string;
  media?: { $type: string };
}

/** Counts a post without keeping its text or its author. */
export function postEvent(post: Post): LiveEvent | null {
  const record = post.commit?.record;
  if (post.commit?.operation !== 'create' || !record) return null;
  const language = CODES.indexOf(record.langs?.[0]?.slice(0, 2) ?? '');
  const embed = `${record.embed?.$type ?? ''} ${record.embed?.media?.$type ?? ''}`;
  const media = embed.includes('images')
    ? 1
    : embed.includes('video')
      ? 2
      : embed.includes('external')
        ? 3
        : 0;
  const kind = record.reply ? 1 : embed.includes('embed.record') ? 2 : 0;
  return {
    id: `${post.time_us}:${post.commit.rkey}`,
    time: post.time_us / 1000,
    codes: [language < 0 ? CODES.length : language, media, kind],
    values: [1, kind === 1 ? 1 : 0, [...(record.text ?? '')].length],
  };
}

export const bluesky: LiveSource = {
  id: 'live-bluesky',
  name: 'Bluesky posts',
  topic: 'Social',
  credit: { text: 'Bluesky Jetstream', url: 'https://github.com/bluesky-social/jetstream' },
  history: 2.5 * MINUTE,
  preset: '1m',
  categories: [
    { name: 'language', label: 'Language', dict: [...Object.values(LANGUAGES), 'Other or unset'] },
    { name: 'media', label: 'Media', dict: MEDIA },
    { name: 'kind', label: 'Kind of post', dict: ['Original', 'Reply', 'Quote'] },
  ],
  numbers: [
    { name: 'posts', label: 'Posts', unit: '' },
    { name: 'replies', label: 'Replies', unit: '' },
    { name: 'length', label: 'Characters', unit: '' },
  ],
  charts: [
    { type: 'stacked', measure: 'posts', split: 'language' },
    { type: 'drivers', measure: 'posts', by: 'language' },
    { type: 'bar', measure: 'length', by: 'language' },
    { type: 'line', measure: 'reply-share' },
    { type: 'heatmap', measure: 'posts', by: 'language', split: 'media' },
    { type: 'table', measure: 'reply-share', by: 'language' },
  ],
  measures: [
    measure('posts', 'Posts', 'sum', '', 'up', 'posts'),
    measure('reply-share', 'Reply share', 'ratio', '%', 'up', 'replies', 'posts'),
    measure('length', 'Characters per post', 'avg', '', 'neutral', 'length'),
  ],
  connect(since, sink) {
    let caughtUp = false;
    let closed = false;
    const socket = new WebSocket(
      `wss://jetstream2.us-east.bsky.network/subscribe?wantedCollections=app.bsky.feed.post&cursor=${since * 1000}`,
    );
    const watch = watchdog(15 * SECOND, () => socket.close());
    socket.onmessage = (message) => {
      watch.seen();
      const post = JSON.parse(message.data as string) as Post;
      const event = postEvent(post);
      if (event) sink.push(event);
      if (!caughtUp && post.time_us / 1000 > Date.now() - 5 * SECOND) {
        caughtUp = true;
        sink.ready(since);
      }
    };
    socket.onclose = () => {
      watch.stop();
      if (!closed) sink.lost();
    };
    return () => {
      closed = true;
      watch.stop();
      socket.close();
    };
  },
};
