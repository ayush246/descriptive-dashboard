import { Component, input } from '@angular/core';

/** Lucide icons (ISC licence), inlined so that only the ones in use are shipped. */
const PATHS = {
  up: 'M7 17 17 7M7 7h10v10',
  down: 'M7 7l10 10M17 7v10H7',
  flat: 'M5 12h14',
  close: 'M18 6 6 18M6 6l12 12',
  check: 'M20 6 9 17l-5-5',
  plus: 'M5 12h14M12 5v14',
  edit: 'M12 20h9M16.4 3.6a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  trash: 'M3 6h18M8 6V4h8v2M6 6l1 15h10l1-15',
  table: 'M3 4h18v16H3zM3 10h18M9 4v16',
  chart: 'M4 4v16h16M8 16v-4M12 16V8M16 16v-6',
  download: 'M12 4v11M7 11l5 5 5-5M4 20h16',
  move: 'M9 5h.01M9 12h.01M9 19h.01M15 5h.01M15 12h.01M15 19h.01',
  data: 'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
  filter: 'M3 5h18l-7 8.5V20l-4-2v-4.5Z',
  layout: 'M3 3h8v10H3zM13 3h8v6h-8zM13 11h8v10h-8zM3 15h8v6H3z',
  alert: 'M12 3 2 20h20ZM12 10v4M12 17h.01',
  info: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 11v5M12 8h.01',
  ask: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14M16 16l5 5',
  menu: 'M4 6h16M4 12h16M4 18h16',
  home: 'M3 10.5 12 3l9 7.5V21h-6v-6H9v6H3z',
  tasks: 'M4 6l1.5 1.5L8 5M4 12l1.5 1.5L8 11M4 18l1.5 1.5L8 17M12 6h8M12 12h8M12 18h8',
  bulb: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-3.8 10.7c.7.6.8 1.4.8 2.3h6c0-.9.1-1.7.8-2.3A6 6 0 0 0 12 3',
  expand: 'M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7',
  more: 'M12 4.5v1M12 11.5v1M12 18.500v1',
  pause: 'M8 5v14M16 5v14',
  play: 'M7 4v16l13-8z',
  upload: 'M12 16V4M7 9l5-5 5 5M4 20h16',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M13 5v4M7 15v4',
  next: 'M5 12h14M13 6l6 6-6 6',
  back: 'M19 12H5M11 6l-6 6 6 6',
  go: 'M9 6l6 6-6 6',
  refresh: 'M20 11a8 8 0 0 0-14.5-4M4 4v4h4M4 13a8 8 0 0 0 14.5 4M20 20v-4h-4',
  trend: 'M3 17l6-6 4 4 8-8M15 7h6v6',
  bars: 'M4 5h14M4 12h9M4 19h5',
  stack: 'M5 20V10M12 20V4M19 20v-7M3 20h18M3 15h4M10 12h4M17 17h4',
  heat: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  drivers: 'M12 3v18M12 7h7M12 12H6M12 17h4',
  hash: 'M5 9h15M4 15h15M10 4 8 20M16 4l-2 16',
  note: 'M5 3h14v12l-6 6H5zM13 21v-6h6',
  coins: 'M9 3a6 6 0 1 0 0 12A6 6 0 0 0 9 3M18 10a6 6 0 1 1-8 8',
  message: 'M4 4h16v12H9l-5 4z',
  book: 'M4 4h6a2 2 0 0 1 2 2v14a2 2 0 0 0-2-2H4zM20 4h-6a2 2 0 0 0-2 2v14a2 2 0 0 1 2-2h6z',
  tram: 'M6 6h12v11H6zM6 12h12M9 21l1.5-4M15 21l-1.5-4M9 3h6M12 3v3',
  link: 'M10 14a4 4 0 0 0 6 .4l3-3a4 4 0 0 0-5.700-5.700l-1.300 1.300M14 10a4 4 0 0 0-6-.4l-3 3a4 4 0 0 0 5.700 5.700l1.300-1.300',
  cloud: 'M7 19a5 5 0 1 1 1-9.900A6 6 0 0 1 19.500 11 4 4 0 0 1 18 19z',
  wind: 'M3 8h11a3 3 0 1 0-3-3M3 12h15a3 3 0 1 1-3 3M3 16h7a2.500 2.500 0 1 1-2.500 2.500',
  pulse: 'M2 12h4l3-8 5 16 3-8h5',
  power: 'M13 2 4 14h7l-1 8 9-12h-7z',
  exchange: 'M4 8h15M15 4l4 4-4 4M20 16H5M9 12l-4 4 4 4',
  news: 'M4 4h13v16H4zM17 9h3v9a2 2 0 0 1-3 1.700M7 8h7M7 12h7M7 16h4',
  shop: 'M4 9h16l-1.500-5h-13zM5 9v11h14V9M10 20v-6h4v6',
  file: 'M6 3h8l4 4v14H6zM14 3v4h4',
} as const;

/** Icons of the datasets in the navigation. */
const DATA: Record<string, keyof typeof PATHS> = {
  'live-crypto': 'coins',
  'live-bluesky': 'message',
  'live-wiki': 'book',
  'live-transit': 'tram',
  'live-bitcoin': 'link',
  'feed-weather': 'cloud',
  'feed-air': 'wind',
  'feed-quakes': 'pulse',
  'feed-power': 'power',
  'feed-fx': 'exchange',
  'feed-news': 'news',
  sample: 'shop',
};
export const dataIcon = (id: string): IconName => DATA[id] ?? 'file';
export const hasArt = (name: string): boolean =>
  name in DATA || name === 'board' || name === 'tasks';

export type IconName = keyof typeof PATHS;

@Component({
  selector: 'app-icon',
  template: `<svg viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="paths[name()]" /></svg>`,
  styles: `
    :host {
      display: inline-flex;
      flex: none;
    }
    svg {
      width: 1em;
      height: 1em;
      fill: none;
      stroke: currentColor;
      stroke-width: 2;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
  `,
})
export class Icon {
  readonly name = input.required<IconName>();
  protected readonly paths = PATHS;
}
