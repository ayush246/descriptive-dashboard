/**
 * SVG path for a small trend in a 100 by 40 box, as a line or as the area under it. The curve goes
 * through every value and never beyond one, so it shows no highs or lows that are not in the data.
 */
export function sparkPath(values: number[], area = false): string {
  const n = values.length;
  if (n < 3) return '';
  const min = Math.min(...values);
  const span = Math.max(...values) - min || 1;
  const step = 98 / (n - 1);
  const y = values.map((v) => 37 - ((v - min) / span) * 34);
  const rise = y.slice(1).map((v, i) => v - y[i]);
  // Flat at every peak and dip, and otherwise never steeper than a monotone curve allows.
  const slope = y.map((_, i) => {
    if (i === 0) return rise[0];
    if (i === n - 1) return rise[n - 2];
    const [a, b] = [rise[i - 1], rise[i]];
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  });
  const f = (v: number) => v.toFixed(1);
  let line = `M1 ${f(y[0])}`;
  for (let i = 1; i < n; i++) {
    const x = 1 + i * step;
    line +=
      `C${f(x - (step * 2) / 3)} ${f(y[i - 1] + slope[i - 1] / 3)}` +
      ` ${f(x - step / 3)} ${f(y[i] - slope[i] / 3)} ${f(x)} ${f(y[i])}`;
  }
  return area ? `${line}L99 40L1 40Z` : line;
}
