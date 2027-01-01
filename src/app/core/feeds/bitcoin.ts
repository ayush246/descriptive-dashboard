import { LiveEvent, LiveSource, SECOND, measure, watchdog } from '../live';

// Blockchain.com: Bitcoin transactions as they are announced, over a WebSocket. No key, no history.

const SATS = 100_000_000;

interface Transaction {
  hash: string;
  size: number;
  inputs: { prev_out?: { value: number; addr?: string } }[];
  out: { value: number }[];
}

export function transactionEvent(tx: Transaction, time: number): LiveEvent {
  const sum = (values: (number | undefined)[]) => values.reduce<number>((a, v) => a + (v ?? 0), 0);
  const moved = sum(tx.out.map((o) => o.value));
  const fee = sum(tx.inputs.map((i) => i.prev_out?.value)) - moved;
  const btc = moved / SATS;
  const from = tx.inputs[0]?.prev_out?.addr ?? '';
  const type = from.startsWith('bc1p')
    ? 0
    : from.startsWith('bc1')
      ? 1
      : from.startsWith('3')
        ? 2
        : 3;
  return {
    id: tx.hash,
    time,
    codes: [btc < 0.01 ? 0 : btc < 0.1 ? 1 : btc < 1 ? 2 : 3, type, Math.min(tx.out.length, 3) - 1],
    values: [btc, 1, fee >= 0 ? fee : NaN, fee >= 0 ? tx.size : NaN],
  };
}

export const bitcoin: LiveSource = {
  id: 'live-bitcoin',
  name: 'Bitcoin payments',
  topic: 'Payments',
  credit: { text: 'Blockchain.com', url: 'https://www.blockchain.com/explorer/api/api_websocket' },
  history: 0,
  preset: '1m',
  categories: [
    {
      name: 'amount',
      label: 'Amount',
      bandOf: ['moved'],
      dict: ['Under 0.01 BTC', '0.01 to 0.1 BTC', '0.1 to 1 BTC', 'Over 1 BTC'],
    },
    { name: 'address', label: 'Address type', dict: ['Taproot', 'SegWit', 'Script', 'Older'] },
    { name: 'outputs', label: 'Paid to', dict: ['1 address', '2 addresses', '3 or more'] },
  ],
  numbers: [
    { name: 'moved', label: 'Moved', unit: 'BTC' },
    { name: 'payments', label: 'Payments', unit: '' },
    { name: 'fee', label: 'Fees', unit: 'sat' },
    { name: 'size', label: 'Size', unit: 'B' },
  ],
  charts: [
    { type: 'line', measure: 'payments' },
    { type: 'bar', measure: 'moved', by: 'amount' },
    { type: 'bar', measure: 'fee-rate', by: 'address' },
    { type: 'stacked', measure: 'payments', split: 'address' },
    { type: 'heatmap', measure: 'payments', by: 'amount', split: 'outputs' },
    { type: 'table', measure: 'moved', by: 'address' },
  ],
  measures: [
    measure('payments', 'Payments', 'sum', '', 'up', 'payments'),
    measure('moved', 'Amount moved', 'sum', 'BTC', 'neutral', 'moved'),
    measure('fee-rate', 'Fee per byte', 'ratio', 'sat', 'down', 'fee', 'size'),
  ],
  connect(_since, sink) {
    let closed = false;
    const socket = new WebSocket('wss://ws.blockchain.info/inv');
    const watch = watchdog(60 * SECOND, () => socket.close());
    socket.onopen = () => {
      socket.send(JSON.stringify({ op: 'unconfirmed_sub' }));
      sink.ready(Date.now());
    };
    socket.onmessage = (message) => {
      watch.seen();
      const data = JSON.parse(message.data as string) as { op: string; x: Transaction };
      if (data.op === 'utx') sink.push(transactionEvent(data.x, Date.now()));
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
