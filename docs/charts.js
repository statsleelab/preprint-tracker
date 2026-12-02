const SVG = 'http://www.w3.org/2000/svg';

function node(tag, attributes, parent, content) {
  const element = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  if (content !== undefined) element.textContent = content;
  parent.append(element);
  return element;
}

function axis(values) {
  const high = Math.max(0, ...values);
  const low = Math.min(0, ...values);
  const rough = (high - low) / 4 || 1;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map(m => m * magnitude).find(n => n >= rough);
  const start = Math.floor(low / step);
  const end = Math.max(Math.ceil(high / step), start + 1);
  return Array.from({ length: end - start + 1 }, (_, i) => (start + i) * step);
}

function linePath(values, x, y, step) {
  let path = '';
  let previous = null;
  values.forEach((value, i) => {
    if (value === null) {
      previous = null;
      return;
    }
    if (previous === null) path += `M${x(i)},${y(value)}`;
    else if (step) path += `H${x(i)}V${y(value)}`;
    else path += `L${x(i)},${y(value)}`;
    previous = value;
  });
  return path;
}

export function pointBand(position, binWidth, left, right) {
  return [Math.max(left, position - binWidth / 2), Math.min(right, position + binWidth / 2)];
}

export function emptyChart(container, reason) {
  delete container.chart;
  const message = document.createElement('p');
  message.className = 'chart-empty';
  message.textContent = reason;
  container.replaceChildren(message);
  container.removeAttribute('tabindex');
  container.removeAttribute('aria-label');
  container.removeAttribute('role');
  container.onkeydown = null;
  container.onblur = null;
}

export function drawChart(container, spec) {
  container.chart = spec;
  const { labels, series, aria, ticks, format, tickFormat = format, milestone, height = 270,
    bar = false, stepped = false } = spec;
  if (!labels.length) {
    emptyChart(container, 'No observations in this view.');
    return;
  }

  const width = container.clientWidth;
  if (width < 80) return;
  const values = series.flatMap(line => line.values.filter(value => value !== null));
  const stacked = labels.map((_, i) => series.reduce((sum, line) => sum + (line.values[i] || 0), 0));
  const levels = ticks || axis(bar ? stacked : values);
  const axisWidth = Math.max(...levels.map(value => tickFormat(value).length)) * 7 + 15;
  const padding = { left: Math.min(Math.max(42, axisWidth), width - 36),
    right: 16, top: milestone?.index >= 0 ? 34 : 16, bottom: 31 };
  const plot = { width: width - padding.left - padding.right, height: height - padding.top - padding.bottom };
  const bottom = height - padding.bottom;
  const binWidth = plot.width / (bar ? labels.length : Math.max(1, labels.length - 1));
  const x = i => padding.left + binWidth * (i + (bar || labels.length === 1 ? 0.5 : 0));
  const low = levels[0];
  const high = levels.at(-1);
  const y = value => padding.top + plot.height * (1 - (value - low) / (high - low));

  container.replaceChildren();
  container.tabIndex = 0;
  container.setAttribute('role', 'group');
  container.setAttribute('aria-label', `${aria}. Use left and right arrow keys to inspect points.`);
  const svg = node('svg', { viewBox: `0 0 ${width} ${height}`, width, height, 'aria-hidden': true }, container);
  const tooltip = document.createElement('div');
  tooltip.className = 'chart-tooltip';
  tooltip.setAttribute('role', 'status');
  tooltip.hidden = true;
  container.append(tooltip);

  for (const value of levels) {
    node('line', { x1: padding.left, y1: y(value), x2: width - padding.right, y2: y(value),
      class: value === 0 ? 'grid baseline' : 'grid' }, svg);
    node('text', { x: padding.left - 8, y: y(value) + 4, 'text-anchor': 'end' }, svg, tickFormat(value));
  }
  const tickSpace = Math.max(1, Math.floor(plot.width / 70));
  const interval = Math.ceil(labels.length / tickSpace);
  let previousRight = -Infinity;
  const lastIndex = labels.length - 1;
  const lastWidth = labels[lastIndex].tick.length * 7;
  const lastLeft = x(lastIndex) - (bar ? lastWidth / 2 : lastWidth);
  labels.forEach((label, i) => {
    const last = i === lastIndex;
    if (!last && i % interval !== 0) return;
    const anchor = last && !bar ? 'end' : i === 0 && !bar ? 'start' : 'middle';
    const labelWidth = label.tick.length * 7;
    const labelLeft = x(i) - (anchor === 'middle' ? labelWidth / 2 : anchor === 'end' ? labelWidth : 0);
    const labelRight = labelLeft + labelWidth;
    if (labelLeft < previousRight + 8 || (!last && labelRight + 8 > lastLeft)) return;
    node('text', { x: x(i), y: bottom + 22, 'text-anchor': anchor }, svg, label.tick);
    previousRight = labelRight;
  });

  if (bar) {
    labels.forEach((_, i) => {
      let base = 0;
      const barWidth = Math.min(binWidth * 0.68, 66);
      for (const line of series) {
        const value = line.values[i];
        if (value > 0) {
          node('rect', { x: x(i) - barWidth / 2, y: y(base + value), width: barWidth,
            height: y(base) - y(base + value), fill: line.color,
            opacity: (line.partial?.[i] ?? labels[i].partial) ? 0.55 : 1 }, svg);
          base += value;
        }
      }
    });
  } else {
    for (const line of series) {
      const first = line.values.findIndex(value => value !== null);
      const last = line.values.findLastIndex(value => value !== null);
      if (first < 0) continue;
      const path = linePath(line.values, x, y, stepped);
      if (line.area && first < last && line.values.slice(first, last + 1).every(value => value !== null)) {
        node('path', { d: `${path}L${x(last)},${bottom}L${x(first)},${bottom}Z`,
          fill: line.color, opacity: 0.10 }, svg);
      }
      node('path', { d: path, fill: 'none', stroke: line.color, 'stroke-width': 2.6,
        'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, svg);
      node('circle', { cx: x(last), cy: y(line.values[last]), r: 3.7, fill: line.color,
        stroke: '#fff', 'stroke-width': 1.2 }, svg);
    }
  }

  if (milestone?.index >= 0) {
    const position = x(milestone.index);
    node('line', { x1: position, y1: padding.top - 4, x2: position, y2: bottom, stroke: '#8063a8',
      'stroke-width': 1.5, 'stroke-dasharray': '5 4' }, svg);
    const atRight = position > width - 140;
    node('text', { x: position + (atRight ? -5 : 5), y: padding.top - 11, class: 'milestone-label',
      'text-anchor': atRight ? 'end' : 'start' }, svg, milestone.label);
  }

  let active = -1;
  const hits = labels.map((_, i) => {
    const [left, right] = pointBand(x(i), binWidth, padding.left, width - padding.right);
    return node('rect', { x: left, y: padding.top, width: right - left, height: plot.height, class: 'hit' }, svg);
  });

  function show(index) {
    if (active >= 0) hits[active].classList.remove('active');
    active = index;
    hits[active].classList.add('active');
    const details = series.filter(line => line.values[index] !== null)
      .map(line => `${line.label} ${format(line.values[index])}`);
    tooltip.textContent = [labels[index].full, ...details, labels[index].extra ||
      (details.length ? '' : 'Data unavailable')].filter(Boolean).join(' · ');
    tooltip.hidden = false;
    tooltip.style.left = `${Math.max(0, Math.min(x(index) + 6, width - tooltip.offsetWidth))}px`;
  }
  function clear() {
    if (active >= 0) hits[active].classList.remove('active');
    active = -1;
    tooltip.hidden = true;
  }
  hits.forEach((hit, i) => {
    hit.addEventListener('pointerenter', () => show(i));
    hit.addEventListener('pointerdown', () => show(i));
  });
  svg.addEventListener('pointerleave', event => {
    if (event.pointerType !== 'touch') clear();
  });
  container.onblur = clear;
  container.onkeydown = event => {
    if (event.key === 'Escape') clear();
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const delta = event.key === 'ArrowLeft' ? -1 : 1;
    let target = Math.max(0, Math.min(labels.length - 1, active + delta));
    if (event.key === 'Home') target = 0;
    if (event.key === 'End') target = labels.length - 1;
    show(target);
  };
}
