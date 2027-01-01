/** Checked for colour-blind safety in this order. Do not reorder. */
export const PALETTE = {
  series: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'],
  other: '#a3a3a3',
  /** The first in a ranking, and the rail that bars run on. */
  lead: '#1540b0',
  track: '#edf1fa',
  ramp: ['#cce3fd', '#9dc8f7', '#6aabf1', '#338ced', '#2370cd', '#1757ac', '#0e3d7e'],
  surface: '#ffffff',
  ink: '#121833',
  muted: '#565f7c',
  grid: '#e6eaf4',
  axis: '#b9c2d8',
};

export const seriesColour = (slot: number): string =>
  slot < 0 ? PALETTE.other : PALETTE.series[slot % 8];
