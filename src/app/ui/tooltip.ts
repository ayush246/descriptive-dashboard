import type { Chart, TooltipModel } from 'chart.js';

export interface Tip {
  title: string;
  rows: { colour?: string; value: string; name: string }[];
}

let box: HTMLElement | undefined;
let owner: object | undefined;

const add = (parent: HTMLElement, className: string, text = '') => {
  const node = document.createElement('span');
  node.className = className;
  node.textContent = text;
  parent.append(node);
  return node;
};

/**
 * One tooltip for all charts, outside the canvas so that small charts cannot cut it off. Built with
 * textContent, because names come from people's files.
 */
export function showTip(chart: Chart, model: TooltipModel<never>, tip: (index: number) => Tip) {
  const index = model.dataPoints?.[0]?.dataIndex;
  if (!model.opacity || index === undefined) return hideTip(chart);
  const canvas = chart.canvas.getBoundingClientRect();
  placeTip(chart, canvas.left + model.caretX, canvas.top + model.caretY, tip(index));
}

/** Shows the tooltip next to a point on the screen. `from` is whatever will hide it again. */
export function placeTip(from: object, x: number, y: number, { title, rows }: Tip): void {
  if (!box) {
    box = document.createElement('div');
    box.className = 'tip';
    box.setAttribute('aria-hidden', 'true');
  }
  // An open modal dialog is in the overlay container, so the tooltip has to come after it.
  if (document.body.lastElementChild !== box) document.body.append(box);
  owner = from;
  box.replaceChildren();
  add(box, 'tip-title', title);
  for (const row of rows) {
    const line = add(box, 'tip-row');
    if (row.colour) add(line, 'tip-key').style.background = row.colour;
    add(line, 'tip-value', row.value);
    add(line, 'tip-name', row.name);
  }
  box.style.display = 'grid';
  const { width, height } = box.getBoundingClientRect();
  const left = x + 14 + width > innerWidth - 8 ? x - width - 14 : x + 14;
  box.style.left = `${Math.max(8, left)}px`;
  box.style.top = `${Math.min(Math.max(8, y - height / 2), innerHeight - height - 8)}px`;
}

export function hideTip(from: object): void {
  if (box && owner === from) box.style.display = 'none';
}
