import { drawChart, emptyChart } from './charts.js';
import { compact, lastMonthComplete, monthName, number, percent, signedPercent, slope, yearOverYear } from './metrics.js';

const $ = id => document.getElementById(id);
const colors = { all: '#11766a', biorxiv: '#11766a', medrxiv: '#455f9e', unlinked: '#ccdeda' };
const dateFormat = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const date = value => dateFormat.format(new Date(`${value}T00:00:00Z`));
const signed = new Intl.NumberFormat('en', { maximumFractionDigits: 1, signDisplay: 'exceptZero' }).format;
const ratio = ([hits, eligible]) => eligible ? percent(hits / eligible) : '—';
let snapshot;
let scopes;
let server = 'all';
let mode = 'annual';

function el(tag, content, className) {
  const element = document.createElement(tag);
  if (content !== undefined) element.textContent = content;
  if (className) element.className = className;
  return element;
}

function metric(label, value, context) {
  const card = el('div', undefined, 'metric');
  card.append(el('div', label, 'label'), el('strong', value), el('small', context));
  return card;
}

function legend(container, series) {
  container.replaceChildren(...series.map(line => {
    const item = el('span');
    const swatch = el('i', undefined, 'swatch');
    swatch.style.background = line.color;
    swatch.setAttribute('aria-hidden', 'true');
    item.append(swatch, line.label);
    return item;
  }));
}

function yearLabel(year, scope) {
  const partial = year === Number(scope.through.slice(0, 4)) && !scope.through.endsWith('-12-31');
  return { tick: `${year}${partial ? '*' : ''}`, full: `${year}${partial ? ' to date' : ''}`, partial };
}

function monthLabel(month, through) {
  const partial = month === through.slice(0, 7) && !lastMonthComplete(through);
  const short = monthName(month);
  return { tick: short, full: `${short}${partial ? ' to date' : ''}`, partial };
}

function annualChange(scope) {
  let years = scope.years.filter(([year]) => !yearLabel(year, scope).partial);
  if (scope.monthly && !scope.monthly[0][0].endsWith('-01')) years = years.slice(1);
  const previous = years.at(-2);
  const recent = years.at(-1);
  return recent && previous?.[1] && recent[0] - previous[0] === 1
    ? [signedPercent(recent[1] / previous[1] - 1), `${recent[0]} vs. ${previous[0]}`]
    : ['—', 'Two complete years required'];
}

function renderVolume(scope) {
  const recentYoY = yearOverYear(scope.monthly, scope.through).filter(([, rate]) => rate !== null).at(-1);
  const year = Number(scope.through.slice(0, 4));
  const totalThisYear = scope.years.find(row => row[0] === year)?.[1] ?? 0;
  $('volume-metrics').replaceChildren(
    metric('Total preprints', number(scope.total), `Since ${scope.years[0]?.[0] ?? year}`),
    metric(`Posted in ${year}`, number(totalThisYear), `Through ${date(scope.through)}`),
    metric('Annual growth', ...annualChange(scope)),
    metric('Monthly growth', recentYoY ? signedPercent(recentYoY[1]) : '—',
      recentYoY ? `${monthName(recentYoY[0])} vs. one year earlier` : 'Year-over-year monthly data unavailable'),
  );

  const buttons = [...$('periods').querySelectorAll('button')];
  for (const button of buttons) {
    button.disabled = !scope.monthly && button.dataset.mode !== 'annual';
    button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
  }
  const sources = scope.id === 'all' && mode !== 'cumulative'
    ? [scopes.get('biorxiv'), scopes.get('medrxiv')] : [scope];
  const periods = mode === 'annual' ? scope.years.map(row => row[0])
    : (mode === 'monthly' ? scope.monthly.slice(-36) : scope.monthly).map(row => row[0]);
  const labels = periods.map(key => mode === 'annual' ? yearLabel(key, scope) : monthLabel(key, scope.through));
  const series = sources.map(source => {
    const data = new Map(mode === 'annual' ? source.years.map(row => row.slice(0, 2)) : source.monthly);
    let running = 0;
    return {
      label: source.id === 'all' ? 'Both servers' : source.label,
      color: colors[source.server || 'all'],
      area: sources.length === 1,
      values: periods.map(key => {
        if (mode === 'cumulative') {
          running += data.get(key);
          return running;
        }
        return data.get(key) ?? null;
      }),
    };
  });
  const titles = {
    annual: ['Preprints by year', scope.monthly ? 'Calendar-year totals. *Current year to date.' : 'Calendar-year totals from the source category report.'],
    monthly: ['Recent monthly postings', 'The latest 36 months. The current month may be incomplete.'],
    cumulative: ['Cumulative preprints', 'Running total of first postings since the start of coverage.'],
  };
  [$('volume-title').textContent, $('volume-description').textContent] = titles[mode];
  legend($('volume-legend'), series);
  drawChart($('volume-chart'), { labels, series, aria: titles[mode][0], bar: mode === 'annual',
    format: number, tickFormat: compact });
}

function renderGrowth(scope) {
  const chart = $('growth-chart');
  const summary = $('growth-summary');
  summary.replaceChildren();
  $('growth-note').textContent = '';
  if (!scope.monthly) {
    emptyChart(chart, 'Choose all categories to inspect monthly growth. Source category reports are annual.');
    return;
  }
  const sources = scope.id === 'all' ? [scope, scopes.get('biorxiv'), scopes.get('medrxiv')] : [scope];
  const growth = sources.map(source => new Map(yearOverYear(source.monthly, source.through)));
  const months = [...growth[0].keys()].filter(month => month >= '2020-12');
  const series = sources.map((source, i) => ({
    label: source.id === 'all' ? 'Both servers' : source.label,
    values: months.map(month => growth[i].get(month) ?? null),
    color: source.id === 'biorxiv' && sources.length > 1 ? '#a65231' : colors[source.id],
  }));
  legend(summary, series);
  drawChart(chart, { labels: months.map(month => monthLabel(month, scope.through)), series, height: 235,
    aria: 'Year-over-year change in monthly preprint postings',
    format: signedPercent, tickFormat: signedPercent,
    milestone: { index: months.indexOf('2022-11'), label: 'ChatGPT release' } });
  const start = slope(scope.monthly, '2020-12', '2022-11');
  const end = slope(scope.monthly, '2022-12', '2024-11');
  if (start !== null && end !== null) {
    for (const [label, value] of [['24 months before', start], ['24 months after', end]]) {
      const part = el('span');
      part.append(`${label} `, el('strong', `${signed(value)} preprints per successive month`));
      summary.append(part);
    }
  }
  $('growth-note').textContent = 'Slopes are linear fits to posting counts in equal 24-month windows. The milestone marks a date for comparison. These trends describe timing and do not establish a cause.';
}

function renderPublication(scope) {
  $('publication-unavailable').hidden = scope.publication_available;
  $('publication-content').hidden = !scope.publication_available;
  if (!scope.publication_available) return;
  const field = !scope.monthly;
  const unlinked = scope.total - scope.linked;
  $('publication-metrics').replaceChildren(
    metric('With a journal link', number(scope.linked), `${percent(scope.linked / scope.total)} of first postings`),
    metric('Without a recorded link', number(unlinked), `${percent(unlinked / scope.total)} of first postings`),
    metric('Median observed delay', scope.delay_median === null ? '—' : `${number(scope.delay_median)} days`,
      `${number(scope.delay_count)} dated links`),
    metric('Estimated time to 50% linked',
      scope.survival_median === null ? '—' : `${number(scope.survival_median)} days`,
      scope.survival_median === null ? '50% threshold not reached' : 'Kaplan–Meier estimate'),
  );

  $('status-description').textContent = field
    ? 'Links available in the publication feed for this category. Asterisks mark partial posting years.'
    : 'Current source-reported links. Newer posting years have had less time to accumulate links.';
  const rawSeries = [
    { label: 'With journal link', color: colors.all, values: scope.years.map(row => row[2]) },
    { label: 'Without recorded link', color: colors.unlinked, values: scope.years.map(row => row[1] - row[2]) },
  ];
  legend($('status-legend'), rawSeries);
  drawChart($('status-chart'), { labels: scope.years.map(row => yearLabel(row[0], scope)), series: rawSeries,
    aria: 'Journal links by posting year', bar: true, format: number, tickFormat: compact });

  const km = scope.survival;
  drawChart($('survival-chart'), {
    labels: km.map(([month, , risk]) => ({
      tick: `${month}m`, full: `${month} months`, extra: `${number(risk)} still at risk after this point`,
    })),
    series: [{ label: 'Without a dated link', color: colors.all, area: true, values: km.map(row => row[1]) }],
    ticks: [0, .25, .5, .75, 1], aria: 'Estimated proportion without a dated journal link',
    format: percent, height: 240, stepped: true,
  });
  $('survival-note').textContent = scope.survival_median === null
    ? 'The estimated curve stays above 50% across the available follow-up.'
    : `The estimate reaches 50% at ${number(scope.survival_median)} days across full follow-up.`;

  const bands = ['0–6m', '6–12m', '12–24m', '24–36m', '36m+'];
  drawChart($('delay-chart'), {
    labels: bands.map(tick => ({ tick, full: tick.replace('m', ' months') })),
    series: [{ label: 'Dated links', color: colors.medrxiv, values: scope.delays }],
    aria: 'Distribution of observed publication delays', format: number, tickFormat: compact,
    height: 240, bar: true,
  });
  $('delay-note').textContent = `${number(scope.delay_count)} dated links with a journal date on or after first posting.`;

  $('fixed-metrics').replaceChildren(...scope.rates.map((rate, index) =>
    metric(`Within ${index + 1} ${index === 0 ? 'year' : 'years'}`, ratio(rate),
      `${number(rate[1])} with full follow-up`)));

  $('cohorts').replaceChildren(...scope.years.toReversed().map(([year, total, linked, rates]) => {
    const row = el('tr');
    const header = el('th', yearLabel(year, scope).full);
    header.scope = 'row';
    row.append(header, el('td', number(total)), el('td', number(linked)));
    for (const rate of rates) {
      const value = el('td', ratio(rate));
      if (rate[1]) value.title = `${number(rate[0])} of ${number(rate[1])} preprints`;
      row.append(value);
    }
    return row;
  }));
}

function populateFields() {
  const select = $('field');
  const previous = select.value;
  function option(label, value) {
    const item = el('option', label);
    item.value = value;
    return item;
  }
  select.replaceChildren(option('All categories', ''));
  for (const source of ['biorxiv', 'medrxiv']) {
    if (server !== 'all' && server !== source) continue;
    const group = el('optgroup');
    group.label = scopes.get(source).label;
    const fields = snapshot.scopes.filter(scope => scope.server === source && scope.id !== source);
    group.append(...fields.map(scope => option(scope.label, scope.id)));
    select.append(group);
  }
  if ([...select.options].some(option => option.value === previous)) select.value = previous;
}

function render() {
  const scope = scopes.get($('field').value || server);
  if (!scope.monthly) mode = 'annual';
  $('coverage').textContent = `Posting data through ${date(scope.through)} · UTC`;
  renderVolume(scope);
  renderGrowth(scope);
  renderPublication(scope);
}

async function start() {
  const response = await fetch('data.json', { cache: 'no-cache' });
  if (!response.ok) throw new Error(`Snapshot HTTP ${response.status}`);
  snapshot = await response.json();
  if (snapshot.schema !== 1 || !snapshot.scopes?.length) throw new Error('Unrecognized snapshot schema');
  scopes = new Map(snapshot.scopes.map(scope => [scope.id, scope]));
  const updated = $('updated');
  updated.dateTime = snapshot.updated_at;
  updated.textContent = new Intl.DateTimeFormat('en', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC',
  }).format(new Date(snapshot.updated_at)) + ' UTC';

  populateFields();
  $('servers').addEventListener('click', event => {
    const button = event.target.closest('[data-server]');
    if (!button) return;
    server = button.dataset.server;
    for (const option of $('servers').querySelectorAll('button')) {
      option.setAttribute('aria-pressed', String(option === button));
    }
    populateFields();
    render();
  });
  $('field').addEventListener('change', render);
  $('periods').addEventListener('click', event => {
    const button = event.target.closest('[data-mode]');
    if (!button || button.disabled) return;
    mode = button.dataset.mode;
    renderVolume(scopes.get($('field').value || server));
  });
  $('dashboard').hidden = false;
  render();
  $('load-status').hidden = true;

  const watcher = new ResizeObserver(entries => {
    for (const { target } of entries) if (target.chart) drawChart(target, target.chart);
  });
  document.querySelectorAll('.chart').forEach(chart => watcher.observe(chart));
  if (window.location.hash) document.getElementById(window.location.hash.slice(1))?.scrollIntoView();
}

start().catch(error => {
  console.error(error);
  $('dashboard').hidden = true;
  $('load-status').textContent = 'The data snapshot could not be loaded. Refresh the page to try again.';
});
