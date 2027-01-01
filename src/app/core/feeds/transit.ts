import type { MqttClient } from 'mqtt';
import { LiveEvent, LiveSource, SECOND, measure, watchdog } from '../live';

// Helsinki Region Transport: each vehicle leaving a stop, over MQTT on a WebSocket. No key, no history.

const MODES = ['bus', 'tram', 'train', 'metro', 'ferry'];

interface Departure {
  tst: string;
  oper: number;
  veh: number;
  /** Seconds ahead of the timetable. Negative when late. */
  dl: number | null;
}

export function departureEvent(topic: string, departure: Departure): LiveEvent | null {
  // Trunk-line buses have a mode of their own, "ubus".
  const mode = MODES.indexOf(topic.split('/')[6]?.replace('ubus', 'bus'));
  if (mode < 0 || typeof departure.dl !== 'number') return null;
  const late = -departure.dl;
  return {
    id: `${departure.oper}:${departure.veh}:${departure.tst}`,
    time: Date.parse(departure.tst),
    codes: [mode, late < -60 ? 0 : late <= 60 ? 1 : late <= 180 ? 2 : 3],
    values: [1, late > 180 ? 1 : 0, late / 60],
  };
}

export const transit: LiveSource = {
  id: 'live-transit',
  name: 'Helsinki transit',
  topic: 'Transport',
  credit: {
    text: 'Helsinki Region Transport, CC BY 4.0',
    url: 'https://digitransit.fi/en/developers/',
  },
  history: 0,
  preset: '1m',
  categories: [
    { name: 'mode', label: 'Vehicle', dict: ['Bus', 'Tram', 'Train', 'Metro', 'Ferry'] },
    {
      name: 'timing',
      label: 'Timing',
      bandOf: ['delay', 'late'],
      dict: ['Early', 'On time', '1 to 3 minutes late', 'Over 3 minutes late'],
    },
  ],
  numbers: [
    { name: 'departures', label: 'Departures', unit: '' },
    { name: 'late', label: 'Late departures', unit: '' },
    { name: 'delay', label: 'Delay', unit: 'min' },
  ],
  charts: [
    { type: 'stacked', measure: 'departures', split: 'timing' },
    { type: 'bar', measure: 'late-share', by: 'mode' },
    { type: 'drivers', measure: 'delay', by: 'mode' },
    { type: 'line', measure: 'delay', split: 'mode' },
    { type: 'heatmap', measure: 'departures', by: 'mode', split: 'timing' },
    { type: 'table', measure: 'delay', by: 'mode' },
  ],
  measures: [
    measure('departures', 'Departures', 'sum', '', 'up', 'departures'),
    measure('late-share', 'Late share', 'ratio', '%', 'down', 'late', 'departures'),
    measure('delay', 'Delay', 'avg', 'min', 'down', 'delay'),
  ],
  connect(_since, sink) {
    let closed = false;
    let client: MqttClient | undefined;
    const lose = () => {
      if (closed) return;
      stop();
      sink.lost();
    };
    // Few vehicles run at night, so silence is normal for longer here.
    const watch = watchdog(90 * SECOND, lose);
    const stop = () => {
      closed = true;
      watch.stop();
      client?.end(true);
    };
    import('mqtt').then(({ default: mqtt }) => {
      if (closed) return;
      client = mqtt.connect('wss://mqtt.hsl.fi:443/', { reconnectPeriod: 0 });
      client.on('connect', () => {
        client!.subscribe('/hfp/v2/journey/ongoing/dep/#');
        sink.ready(Date.now());
      });
      client.on('message', (topic, message) => {
        watch.seen();
        const data = JSON.parse(message.toString()) as { DEP?: Departure };
        const event = data.DEP && departureEvent(topic, data.DEP);
        if (event) sink.push(event);
      });
      client.on('error', lose);
      client.on('close', lose);
    }, lose);
    return stop;
  },
};
