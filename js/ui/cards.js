// What a reply can show besides words: a graph or a set of pictures.
// Labels and names come from outside sources, so they are only ever added as text.
import { number } from '../tools/charts.js';

const COLORS = ['#d28e05', '#338ced', '#e24d8b']; // checked together for colour-blind readers on this background
const SURFACE = '#0d0500';

const make = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
};
const svg = (tag, attributes, text) => {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  if (text != null) node.textContent = text;
  return node;
};

export function renderCard(card) {
  return card.pictures ? renderPictures(card.pictures) : renderChart(card);
}

// ---------- Pictures

function renderPictures(pictures) {
  const grid = make('div', 'card pictures');
  for (const { src, page, name, by, license } of pictures) {
    const figure = make('figure');
    const button = make('button');
    button.type = 'button';
    button.title = 'Bigger or smaller';
    button.setAttribute('aria-expanded', 'false');
    const img = make('img');
    img.alt = name;
    img.referrerPolicy = 'no-referrer';
    img.onerror = () => {
      figure.remove();
      if (!grid.querySelector('figure')) grid.replaceChildren(make('p', 'waiting-not', "The pictures couldn't load. A school or work filter may be blocking them."));
    };
    img.src = src;
    button.onclick = () => button.setAttribute('aria-expanded', figure.classList.toggle('big'));
    button.append(img);
    const credit = make('a', '', [by, license].filter(Boolean).join(' · ') || 'Source');
    credit.href = page;
    credit.target = '_blank';
    credit.rel = 'noopener noreferrer';
    credit.title = `${name}\n${page}`;
    const caption = make('figcaption', '', '');
    caption.append(make('span', '', name), credit);
    figure.append(button, caption);
    grid.append(figure);
  }
  return grid;
}

// ---------- Graphs

// Clean, evenly spaced steps that cover the values.
export function ticks(low, high, count = 5) {
  if (!(high > low)) high = low + 1;
  const rough = (high - low) / count;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= rough);
  const start = Math.floor(low / step);
  const end = Math.ceil(high / step - 1e-9);
  return Array.from({ length: end - start + 1 }, (_, i) => Number(((start + i) * step).toPrecision(12)));
}

function renderChart(chart) {
  const card = make('div', 'card chart');
  card.append(make('h4', '', chart.title));
  if (chart.measure && chart.series.length === 1) card.append(make('p', 'sub', chart.measure));
  if (chart.series.length > 1) {
    const legend = card.appendChild(make('div', `legend ${chart.kind}`));
    chart.series.forEach(({ name }, i) => {
      const key = make('i');
      key.style.background = COLORS[i];
      const item = make('span');
      item.append(key, name);
      legend.append(item);
    });
  }
  const plot = card.appendChild(make('div', 'plot'));
  const tip = make('div', 'tip');
  tip.hidden = true;
  let width = 0;
  const draw = () => {
    const now = Math.round(plot.clientWidth);
    if (!now || now === width) return;
    width = now;
    plot.replaceChildren((chart.kind === 'line' ? drawLines : drawBars)(chart, width, tip), tip);
    tip.hidden = true;
  };
  new ResizeObserver(() => requestAnimationFrame(draw)).observe(plot);

  const foot = card.appendChild(make('p', 'sub'));
  if (chart.source) {
    const link = make('a', '', chart.source.name);
    link.href = chart.source.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    foot.append('Source: ', link);
  } else foot.append('Source: the numbers you gave');
  if (chart.more) foot.append(`. ${chart.more}.`);
  card.append(asTable(chart));
  return card;
}

// Every value in full, for checking and for screen readers.
function asTable(chart) {
  const box = make('details');
  box.append(make('summary', '', 'Show the numbers'));
  const table = box.appendChild(make('table'));
  const row = (cells, tag) => { const tr = table.appendChild(make('tr')); for (const c of cells) tr.append(make(tag, '', c)); };
  row(['', ...chart.series.map((s) => s.name)], 'th');
  chart.labels.forEach((label, i) => row([chart.notes?.[i] ? `${label} ${chart.notes[i]}` : label, ...chart.series.map(({ values }) => exact(values[i], chart))], 'td'));
  return box;
}
const exact = (v, { prefix = '', suffix = '' }) => (Number.isFinite(v) ? `${v < 0 ? '-' : ''}${prefix}${Math.abs(v).toLocaleString('en-US', { maximumFractionDigits: 2 })}${suffix}` : 'no data');

function showTip(tip, chart, index, x, y, width) {
  tip.replaceChildren(make('div', 'when', [chart.labels[index], chart.notes?.[index]].filter(Boolean).join(' ')));
  chart.series.forEach(({ name, values }, i) => {
    const line = tip.appendChild(make('div'));
    const key = make('i');
    key.style.background = COLORS[i];
    line.append(key, make('strong', '', exact(values[index], chart)));
    if (chart.series.length > 1) line.append(` ${name}`);
  });
  tip.hidden = false;
  tip.style.left = `${Math.max(0, Math.min(x + 12 + tip.offsetWidth > width ? x - tip.offsetWidth - 12 : x + 12, width - tip.offsetWidth))}px`;
  tip.style.top = `${Math.max(0, y)}px`;
}

const short = (chart) => (v) => number(v, { prefix: chart.prefix, suffix: chart.suffix === '%' ? '%' : '', short: true });
const frame = (chart, width, height) => svg('svg', { width, height, viewBox: `0 0 ${width} ${height}`, role: 'img', tabindex: 0, 'aria-label': `${chart.title}. Use the arrow keys to read values.` });

// Arrow keys step through the values, as a pointer would.
function keys(node, count, show, hide) {
  let at = -1;
  node.addEventListener('keydown', (event) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    event.stopPropagation();
    at = Math.max(0, Math.min(at + step, count - 1));
    show(at);
  });
  node.addEventListener('blur', hide);
  node.addEventListener('pointerleave', hide);
}

function drawLines(chart, width, tip) {
  const { labels, series } = chart;
  const height = Math.round(Math.max(170, Math.min(width * 0.5, 300)));
  const all = series.flatMap((s) => s.values).filter(Number.isFinite);
  const [low, high] = [Math.min(...all), Math.max(...all)];
  const scale = ticks(low >= 0 && low < high * 0.6 ? 0 : low, high, 4);
  const [bottom, top] = [scale[0], scale.at(-1)];
  const say = short(chart);
  const left = Math.max(...scale.map((t) => say(t).length)) * 7 + 10;
  const right = width - 14;
  const [up, down] = [12, height - 24];
  const x = (i) => left + ((right - left) * i) / Math.max(1, labels.length - 1);
  const y = (v) => down - ((down - up) * (v - bottom)) / (top - bottom);
  const root = frame(chart, width, height);
  for (const t of scale) {
    root.append(svg('line', { x1: left, x2: right, y1: y(t), y2: y(t), class: 'grid' }), svg('text', { x: left - 7, y: y(t) + 4, 'text-anchor': 'end' }, say(t)));
  }
  const longest = Math.max(...labels.map((l) => l.length)) * 7 + 14;
  const every = Math.max(1, Math.ceil(labels.length / Math.max(2, Math.floor((right - left) / longest))));
  labels.forEach((label, i) => {
    if (i % every) return;
    root.append(svg('text', { x: x(i), y: height - 6, 'text-anchor': i === 0 ? 'start' : x(i) + longest / 2 > width ? 'end' : 'middle' }, label));
  });
  series.forEach(({ values }, s) => {
    // A missing value leaves a gap rather than a guess.
    let path = '';
    values.forEach((v, i) => { if (Number.isFinite(v)) path += `${Number.isFinite(values[i - 1]) ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`; });
    root.append(svg('path', { d: path, fill: 'none', stroke: COLORS[s], 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
    const last = values.findLastIndex(Number.isFinite);
    values.forEach((v, i) => {
      const alone = Number.isFinite(v) && !Number.isFinite(values[i - 1]) && !Number.isFinite(values[i + 1]);
      if (Number.isFinite(v) && (labels.length <= 20 || alone || i === last)) root.append(svg('circle', { cx: x(i), cy: y(v), r: 4, fill: COLORS[s], stroke: SURFACE, 'stroke-width': 2 }));
    });
  });
  const cross = root.appendChild(svg('line', { y1: up, y2: down, class: 'cross', visibility: 'hidden' }));
  const show = (i) => {
    cross.setAttribute('x1', x(i));
    cross.setAttribute('x2', x(i));
    cross.setAttribute('visibility', 'visible');
    showTip(tip, chart, i, x(i), up, width);
  };
  const hide = () => { cross.setAttribute('visibility', 'hidden'); tip.hidden = true; };
  const near = (event) => show(Math.max(0, Math.min(Math.round(((event.offsetX - left) / (right - left)) * (labels.length - 1)), labels.length - 1)));
  root.addEventListener('pointermove', near);
  root.addEventListener('pointerdown', near);
  keys(root, labels.length, show, hide);
  return root;
}

// Bars lie on their side, so long names stay readable.
function drawBars(chart, width, tip) {
  const { labels, series } = chart;
  const thick = series.length > 1 ? 12 : 18;
  const band = series.length * (thick + 2) + 10;
  const height = labels.length * band + 6;
  const all = series.flatMap((s) => s.values).filter(Number.isFinite);
  const [low, high] = [Math.min(0, ...all), Math.max(0, ...all)];
  const say = short(chart);
  const room = Math.min(Math.max(...labels.map((l) => l.length)) * 7 + 10, width * 0.38);
  const value = Math.max(...all.map((v) => say(v).length)) * 7.5 + 10;
  const left = room + (low < 0 ? value : 0);
  const x = (v) => left + ((width - value - left) * (v - low)) / (high - low || 1);
  const root = frame(chart, width, height);
  const bands = labels.map((label, i) => {
    const y = i * band + 5;
    const group = root.appendChild(svg('g', { class: 'band' }));
    const fits = Math.floor(room / 7) - 1;
    group.append(svg('rect', { x: 0, y: i * band, width, height: band, fill: 'transparent' }));
    group.append(svg('text', { x: room - 8, y: y + (band - 10) / 2 + 4, 'text-anchor': 'end' }, label.length > fits ? `${label.slice(0, fits - 1)}…` : label));
    series.forEach(({ values }, s) => {
      const v = values[i];
      if (!Number.isFinite(v)) return;
      const [a, b] = [x(0), x(v)];
      const [t, r] = [y + s * (thick + 2), Math.min(4, Math.abs(b - a))];
      const out = v < 0 ? -1 : 1;
      group.append(svg('path', { fill: COLORS[s], d: `M${a} ${t}H${b - out * r}Q${b} ${t} ${b} ${t + r}V${t + thick - r}Q${b} ${t + thick} ${b - out * r} ${t + thick}H${a}Z` }));
      group.append(svg('text', { x: b + out * 6, y: t + thick / 2 + 4, 'text-anchor': out < 0 ? 'end' : 'start', class: 'value' }, say(v)));
    });
    return group;
  });
  root.append(svg('line', { x1: x(0), x2: x(0), y1: 0, y2: height, class: 'grid' }));
  const hide = () => { bands.forEach((b) => b.classList.remove('on')); tip.hidden = true; };
  const show = (i, px = width / 2) => { hide(); bands[i].classList.add('on'); showTip(tip, chart, i, px, Math.min(i * band, height - 40), width); };
  bands.forEach((group, i) => {
    group.addEventListener('pointermove', (event) => show(i, event.offsetX));
    group.addEventListener('pointerdown', (event) => show(i, event.offsetX));
  });
  keys(root, labels.length, show, hide);
  return root;
}
