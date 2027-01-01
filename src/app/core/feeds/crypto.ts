import { LiveEvent, LiveSource, MINUTE, SECOND, Sink, measure, watchdog } from '../live';

// ---- Coinbase: public trades over a WebSocket, with recent ones over REST. No key. ----

const COINS = ['BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'ADA', 'LTC'];

interface Trade {
  trade_id: number;
  /** The side of the order that was waiting. The person who acted is on the other side. */
  side: 'buy' | 'sell';
  size: string;
  price: string;
  time: string;
}

export function tradeEvent(coin: number, trade: Trade): LiveEvent {
  const value = Number(trade.size) * Number(trade.price);
  const bought = trade.side === 'sell';
  const size = value < 100 ? 0 : value < 1000 ? 1 : value < 10_000 ? 2 : 3;
  return {
    id: `${coin}:${trade.trade_id}`,
    time: Date.parse(trade.time),
    codes: [coin, size, bought ? 0 : 1],
    values: [value, bought ? value : 0, 1],
  };
}

export const crypto: LiveSource = {
  id: 'live-crypto',
  name: 'Crypto trades',
  topic: 'Markets',
  credit: { text: 'Coinbase Exchange', url: 'https://docs.cdp.coinbase.com/exchange' },
  history: 11 * MINUTE,
  preset: '5m',
  categories: [
    { name: 'coin', label: 'Coin', dict: COINS },
    {
      name: 'size',
      label: 'Trade size',
      bandOf: ['value'],
      dict: ['Under $100', '$100 to $1K', '$1K to $10K', 'Over $10K'],
    },
    { name: 'side', label: 'Side', dict: ['Buying', 'Selling'] },
  ],
  numbers: [
    { name: 'value', label: 'Traded value', unit: '$' },
    { name: 'bought', label: 'Bought value', unit: '$' },
    { name: 'trades', label: 'Trades', unit: '' },
  ],
  charts: [
    { type: 'line', measure: 'value' },
    { type: 'drivers', measure: 'value', by: 'coin' },
    { type: 'bar', measure: 'buy-share', by: 'coin' },
    { type: 'stacked', measure: 'value', split: 'size' },
    { type: 'heatmap', measure: 'value', by: 'coin', split: 'size' },
    { type: 'table', measure: 'value', by: 'coin' },
  ],
  measures: [
    measure('value', 'Traded value', 'sum', '$', 'up', 'value'),
    measure('buy-share', 'Buying share', 'ratio', '%', 'up', 'bought', 'value'),
    measure('trades', 'Trades', 'sum', '', 'up', 'trades'),
    measure('trade-size', 'Average trade', 'ratio', '$', 'neutral', 'value', 'trades'),
  ],
  connect(since, sink) {
    let closed = false;
    const abort = new AbortController();
    const socket = new WebSocket('wss://ws-feed.exchange.coinbase.com');
    const watch = watchdog(15 * SECOND, () => socket.close());
    socket.onopen = () => {
      socket.send(
        JSON.stringify({
          type: 'subscribe',
          product_ids: COINS.map((c) => `${c}-USD`),
          channels: ['matches', 'heartbeat'],
        }),
      );
      // Subscribing first and loading history second leaves no gap between the two.
      pastTrades(since, sink, abort.signal).then(
        (from) => closed || sink.ready(from),
        () => socket.close(),
      );
    };
    socket.onmessage = (message) => {
      watch.seen();
      const data = JSON.parse(message.data as string) as Trade & {
        type: string;
        product_id: string;
      };
      if (data.type === 'match')
        sink.push(tradeEvent(COINS.indexOf(data.product_id.split('-')[0]), data));
      if (data.type === 'error') socket.close();
    };
    socket.onclose = () => {
      watch.stop();
      abort.abort();
      if (!closed) sink.lost();
    };
    return () => {
      closed = true;
      watch.stop();
      abort.abort();
      socket.close();
    };
  },
};

/**
 * A page holds 1,000 trades: about a minute of Bitcoin, but far longer for a quiet coin. Pages are
 * read until every coin reaches back equally far, or a busy coin would seem to come from nowhere.
 */
async function pastTrades(since: number, sink: Sink, signal: AbortSignal): Promise<number> {
  const MAX_PAGES = 12;
  let next = 0;
  // The public limit is 10 requests a second.
  const turn = async () => {
    const now = Date.now();
    next = Math.max(now, next + 160);
    await new Promise((resolve) => setTimeout(resolve, next - now));
  };
  /** Being told to slow down is normal on a shared address, so wait and ask again. */
  const getPage = async (url: string): Promise<Response> => {
    for (let attempt = 1; ; attempt++) {
      await turn();
      const response = await fetch(url, { signal });
      if (response.status !== 429 || attempt === 5) return response;
      next = Date.now() + attempt * SECOND;
    }
  };
  const reached = await Promise.all(
    COINS.map(async (name, coin) => {
      let after = '';
      let oldest = Date.now();
      for (let page = 0; page < MAX_PAGES && oldest > since; page++) {
        const response = await getPage(
          `https://api.exchange.coinbase.com/products/${name}-USD/trades?limit=1000${after}`,
        );
        if (!response.ok) throw new Error(`Coinbase answered ${response.status}`);
        const trades = (await response.json()) as Trade[];
        if (!trades.length) return since;
        for (const trade of trades) sink.push(tradeEvent(coin, trade));
        const last = trades[trades.length - 1];
        oldest = Date.parse(last.time);
        after = `&after=${last.trade_id}`;
      }
      return Math.max(since, oldest);
    }),
  );
  return Math.max(...reached);
}
