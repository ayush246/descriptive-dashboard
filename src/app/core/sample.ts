import { Dataset, Measure } from './model';
import { buildDataset, Cell, defaultMeasures } from './dataset';
import { dayToIso, isoToDay } from './format';

/**
 * A made-up online shop with a few events planted in it, so there is something to find:
 * paid ads fade in the North, furniture returns climb, and one day the checkout is down.
 */
export function sampleDataset(): Dataset {
  let seed = 20261;
  const random = () => {
    seed = (seed * 48271) % 2147483647;
    return seed / 2147483647;
  };
  const noise = (spread: number) => 1 + (random() + random() + random() - 1.5) * spread;

  const regions: [string, number][] = [
    ['North', 1.15],
    ['South', 0.9],
    ['East', 0.75],
    ['West', 1],
  ];
  const products: [string, number, number, number][] = [
    // name, demand, price, share returned
    ['Electronics', 1.1, 148, 0.07],
    ['Furniture', 0.45, 265, 0.08],
    ['Clothing', 1.7, 46, 0.13],
    ['Kitchen', 1, 62, 0.05],
    ['Outdoor', 0.7, 88, 0.06],
  ];
  const channels: [string, number][] = [
    ['Search', 1.2],
    ['Paid ads', 1],
    ['Email', 0.6],
  ];

  const end = isoToDay('2026-12-31');
  const start = end - 7 * 104 + 1;
  const outage = isoToDay('2026-11-17');
  const rows: Cell[][] = [];
  for (let day = start; day <= end; day++) {
    const weekday = new Date(day * 86_400_000).getUTCDay();
    const growth = 1 + (0.22 * (day - start)) / (end - start);
    const weekend = weekday === 0 || weekday === 6 ? 1.25 : 1;
    const daily = growth * weekend * noise(0.12) * (day === outage ? 0.18 : 1);
    for (const [region, regionSize] of regions) {
      for (const [product, demand, price, returned] of products) {
        for (const [channel, reach] of channels) {
          let factor = 1;
          if (region === 'North' && channel === 'Paid ads' && day > end - 70) factor = 0.38;
          if (product === 'Outdoor' && channel === 'Email')
            factor *= 1 + (0.9 * (day - start)) / (end - start);
          const orders = Math.max(
            0,
            Math.round(9 * demand * regionSize * reach * factor * daily * noise(0.5)),
          );
          const rate = returned * (product === 'Furniture' && day > end - 60 ? 2.3 : 1);
          let returns = 0;
          for (let i = 0; i < orders; i++) if (random() < rate) returns++;
          const revenue = Math.round(orders * price * noise(0.16));
          const delivery = (region === 'East' ? 4.6 : 3.1) * noise(0.3);
          rows.push([
            dayToIso(day),
            region,
            product,
            channel,
            `$${revenue}`,
            orders,
            returns,
            +delivery.toFixed(1),
          ]);
        }
      }
    }
  }
  const ds = buildDataset(
    'Sample shop',
    ['date', 'region', 'product', 'channel', 'revenue', 'orders', 'returns', 'delivery_days'],
    rows,
  );
  return { ...ds, id: 'sample' };
}

export function sampleMeasures(ds: Dataset): Measure[] {
  const base = defaultMeasures(ds);
  const [revenue, ...rest] = base;
  return [
    revenue,
    {
      id: 'return-rate',
      label: 'Return rate',
      kind: 'ratio',
      field: 'returns',
      per: 'orders',
      unit: '%',
      better: 'down',
    },
    {
      id: 'order-value',
      label: 'Average order value',
      kind: 'ratio',
      field: 'revenue',
      per: 'orders',
      unit: '$',
      better: 'up',
    },
    ...rest,
  ];
}
