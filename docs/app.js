import { drawChart, emptyChart } from './charts.js';
import { compact, completeMonths, completeYears, lastMonthComplete, monthName, number, percent, sharedGrowth,
  signedPercent, slope, yearOverYear } from './metrics.js';

const $ = id => document.getElementById(id);
const colors = {
  all: '#16443e', biorxiv: '#11766a', medrxiv: '#455f9e', unlinked: '#ccdeda',
  arxiv: '#a53042', ssrn: '#64508c', 'research-square': '#785331', chemrxiv: '#af5b15',
  psyarxiv: '#a24780', socarxiv: '#397b98', eartharxiv: '#62822a', techrxiv: '#554635',
  'preprints-org': '#96721f',
};
const dateFormat = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const date = value => dateFormat.format(new Date(`${value}T00:00:00Z`));
const signed = new Intl.NumberFormat('en', { maximumFractionDigits: 1, signDisplay: 'exceptZero' }).format;
const ratio = ([hits, eligible]) => eligible ? percent(hits / eligible) : '—';
let snapshot;
let scopes;
let serverScopes;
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

function optionsFor(scope) {
  return scope.id === 'all' ? serverScopes : [scope];
}

function seriesColor(source) {
  return colors[source.server || source.id] || colors.all;
}

function isPartialYear(year, source) {
  const start = source.start || source.monthly?.[0]?.[0];
  return (Number(start?.slice(0, 4)) === year && start.slice(5, 7) !== '01') ||
    (Number(source.through.slice(0, 4)) === year && !source.through.endsWith('-12-31'));
}

function volumeLabel(key, sources, byYear) {
  if (!byYear) return { tick: monthName(key), full: monthName(key) };
  const partial = sources.some(source => isPartialYear(key, source));
  return partial ? { tick: `${key}*`, full: `${key} · partial coverage`, partial } :
    { tick: String(key), full: String(key) };
}

function unionKeys(series) {
  return [...new Set(series.flatMap(rows => rows.map(([key]) => key)))].sort();
}

function sumPeriods(series) {
  const totals = new Map();
  for (const rows of series) {
    for (const [key, count] of rows) totals.set(key, (totals.get(key) || 0) + count);
  }
  return [...totals].sort(([left], [right]) => left < right ? -1 : 1);
}

function renderVolume(scope) {
  const sources = optionsFor(scope);
  const annualRows = sources.map(source => source.years.map(row => row.slice(0, 2)));
  const monthlySources = sources.filter(source => source.monthly);
  const monthRows = monthlySources.map(source => completeMonths(source.monthly, source.through));
  const yearly = sharedGrowth(sources.map(completeYears), year => year - 1);
  const monthly = sharedGrowth(monthRows, month => `${Number(month.slice(0, 4)) - 1}${month.slice(4)}`);
  const lastYear = Math.max(...sources.map(source => source.years.at(-1)[0]));
  const totals = sumPeriods(annualRows);
  const thisYear = totals.at(-1)[1];
  const total = totals.reduce((sum, [, count]) => sum + count, 0);
  const firstYear = totals[0][0];
  const comparing = change => scope.id === 'all' ? ` · ${change.sources} servers` : '';

  $('volume-scope').textContent = scope.id === 'all'
    ? 'A paper posted on multiple servers is counted once on each server.'
    : scope.source === 'Crossref'
      ? 'Counts use the posting metadata registered in Crossref.'
      : scope.id === 'arxiv'
        ? 'New submissions from the official arXiv monthly report.'
        : 'One count per first posting in the selected scope.';
  $('volume-metrics').replaceChildren(
    metric('Tracked postings', number(total), `Since ${firstYear}`),
    metric(`Posted in ${lastYear}`, number(thisYear),
      scope.id === 'all' ? 'Through each server’s coverage date' : `Through ${date(scope.through)}`),
    metric('Annual growth', yearly ? signedPercent(yearly.rate) : '—',
      yearly ? `${yearly.key} vs. ${yearly.prior}${comparing(yearly)}` : 'Two complete years required'),
    metric('Monthly growth', monthly ? signedPercent(monthly.rate) : '—',
      monthly ? `${monthName(monthly.key)} vs. one year earlier${comparing(monthly)}` : 'Monthly comparison unavailable'),
  );

  for (const button of $('periods').querySelectorAll('button')) {
    button.disabled = button.dataset.mode === 'monthly' && !monthRows.some(rows => rows.length);
    button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
  }

  const monthlyCumulative = mode === 'cumulative' && scope.id !== 'all' &&
    scope.monthly?.reduce((sum, [, count]) => sum + count, 0) === total;
  const byYear = mode !== 'monthly' && !monthlyCumulative;
  const chartSources = byYear ? sources : monthlySources;
  const cumulativeRows = monthlyCumulative ? scope.monthly : totals;
  const periods = mode === 'cumulative' ? cumulativeRows.map(row => row[0])
    : byYear ? totals.map(row => row[0]) : unionKeys(monthRows).slice(-36);
  const labels = periods.map(key => {
    const label = volumeLabel(key, chartSources, byYear);
    if (monthlyCumulative && key === scope.through.slice(0, 7) && !lastMonthComplete(scope.through)) {
      label.full += ' to date';
    }
    return label;
  });
  let series;
  if (mode === 'cumulative') {
    let running = 0;
    const values = cumulativeRows.map(([, count]) => (running += count));
    series = [{ label: scope.label, color: seriesColor(scope), values, area: true }];
  } else {
    const lookups = (byYear ? annualRows : monthRows).map(rows => new Map(rows));
    series = chartSources.map((source, i) => ({
      label: source.label, color: seriesColor(source),
      area: chartSources.length === 1,
      values: periods.map(key => lookups[i].get(key) ?? null),
      partial: byYear ? periods.map(year => isPartialYear(year, source)) : undefined,
    }));
  }
  const titles = {
    annual: ['Preprints by year', 'Calendar-year totals. *One or more servers have partial coverage that year.'],
    monthly: ['Recent monthly postings', 'Up to 36 completed months. Each line ends at its latest covered month.'],
    cumulative: ['Cumulative postings', monthlyCumulative
      ? 'Running total by month, including any current-month postings.'
      : 'Running total by calendar year, including any year-to-date counts.'],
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
  $('growth-legend').replaceChildren();
  $('growth-note').textContent = '';
  const sources = optionsFor(scope).filter(source => source.monthly);
  if (!sources.length) {
    emptyChart(chart, 'This source reports annual posting counts. Choose a server with monthly data.');
    return;
  }
  const growth = sources.map(source => yearOverYear(source.monthly, source.through));
  const dates = unionKeys(growth).filter(month => month >= '2020-12');
  const series = sources.map((source, i) => {
    const data = new Map(growth[i]);
    return { label: source.label, color: seriesColor(source), values: dates.map(month => data.get(month) ?? null) };
  }).filter(line => line.values.some(value => value !== null));
  if (!series.length) {
    emptyChart(chart, 'Year-over-year growth needs a covered month in two consecutive years.');
    return;
  }
  legend($('growth-legend'), series);
  drawChart(chart, { labels: dates.map(key => volumeLabel(key, sources, false)), series, height: 235,
    aria: 'Year-over-year change in monthly preprint postings',
    format: signedPercent, tickFormat: signedPercent,
    milestone: { index: dates.indexOf('2022-11'), label: 'ChatGPT release' } });

  const before = ['2020-12', '2022-11'];
  const after = ['2022-12', '2024-11'];
  const slopes = sources.map(source => {
    const months = completeMonths(source.monthly, source.through);
    return [slope(months, ...before), slope(months, ...after)];
  }).filter(pair => pair.every(value => value !== null));
  if (slopes.length) {
    if (scope.id === 'all') summary.append(el('span', `${slopes.length} servers with complete data in both windows`));
    for (const [i, label] of ['24 months before', '24 months after'].entries()) {
      const value = slopes.reduce((sum, pair) => sum + pair[i], 0);
      const part = el('span');
      part.append(`${label} `, el('strong', `${signed(value)} preprints per successive month`));
      summary.append(part);
    }
  }
  $('growth-note').textContent = 'Each line compares the same calendar month one year apart within a server. The fits use equal 24-month windows around November 2022. The trends describe timing and do not establish a cause.';
}

function renderPublication(scope) {
  $('publication-scope').textContent = scope.id === 'all'
    ? 'Journal linkage and delay estimates for bioRxiv and medRxiv.'
    : `Source-reported journal links and publication delays for ${scope.label}.`;
  $('publication-unavailable').hidden = scope.publication_available;
  $('publication-content').hidden = !scope.publication_available;
  if (!scope.publication_available) {
    const category = scope.id.includes('/');
    if (!category) $('publication-scope').textContent = 'Journal publication tracking covers bioRxiv and medRxiv.';
    $('publication-unavailable').textContent = category
      ? 'The category reports disagree on cohort membership. Publication estimates are unavailable for this category.'
      : `Posting counts are available for ${scope.label}. Choose bioRxiv or medRxiv for journal linkage, delays, and publication rates.`;
    return;
  }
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

function option(label, value) {
  const item = el('option', label);
  item.value = value;
  return item;
}

function coverageStart(scope) {
  return scope.start || `${scope.monthly[0][0]}-01`;
}

function renderServerTable() {
  const rows = serverScopes.map(scope => {
    const row = el('tr');
    const name = el('th', scope.label);
    name.scope = 'row';
    const source = el('td');
    const link = el('a', scope.source || 'Rxiv API');
    link.href = scope.source_url || 'https://api.biorxiv.org/';
    source.append(link);
    const start = scope.monthly ? monthName(coverageStart(scope).slice(0, 7)) : String(scope.years[0][0]);
    row.append(name, el('td', number(scope.total)), el('td', start),
      el('td', date(scope.through)), source);
    return row;
  });
  $('source-rows').replaceChildren(...rows);
}

function populateFields() {
  const select = $('field');
  const previous = select.value;
  select.replaceChildren(option('All categories', ''));
  for (const source of ['biorxiv', 'medrxiv']) {
    if (server !== 'all' && server !== source) continue;
    const fields = snapshot.scopes.filter(scope => scope.server === source && scope.id !== source);
    if (!fields.length) continue;
    const group = el('optgroup');
    group.label = scopes.get(source).label;
    group.append(...fields.map(scope => option(scope.label, scope.id)));
    select.append(group);
  }
  select.disabled = select.options.length === 1;
  if ([...select.options].some(option => option.value === previous)) select.value = previous;
}

function render() {
  const scope = scopes.get($('field').value || server);
  if (mode === 'monthly' && !optionsFor(scope).some(source => completeMonths(source.monthly, source.through).length)) {
    mode = 'annual';
  }
  $('coverage').textContent = scope.id === 'all'
    ? `${serverScopes.length} servers · coverage varies by source`
    : `Posting data through ${date(scope.through)} · UTC`;
  renderVolume(scope);
  renderGrowth(scope);
  renderPublication(scope);
}

async function loadSnapshot(file) {
  const response = await fetch(file, { cache: 'no-cache' });
  if (!response.ok) throw new Error(`${file} HTTP ${response.status}`);
  const payload = await response.json();
  if (payload.schema !== 1 || !payload.scopes?.length) throw new Error(`Unrecognized schema in ${file}`);
  return payload;
}

async function start() {
  const [primary, extended] = await Promise.allSettled([loadSnapshot('data.json'), loadSnapshot('servers.json')]);
  if (primary.status === 'rejected') throw primary.reason;
  snapshot = primary.value;
  const extra = extended.status === 'fulfilled' ? extended.value.scopes : [];
  scopes = new Map([...snapshot.scopes, ...extra].map(scope => [scope.id, scope]));
  serverScopes = [scopes.get('biorxiv'), scopes.get('medrxiv'), ...extra];
  $('server').append(...serverScopes.map(scope => option(scope.label, scope.id)));
  renderServerTable();

  const updated = $('updated');
  updated.dateTime = snapshot.updated_at;
  updated.textContent = new Intl.DateTimeFormat('en', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC',
  }).format(new Date(snapshot.updated_at)) + ' UTC';

  populateFields();
  $('server').addEventListener('change', event => {
    server = event.target.value;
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
  $('load-status').hidden = extended.status === 'fulfilled';
  if (extended.status === 'rejected') {
    $('load-status').textContent = 'The additional server data could not be loaded. Showing bioRxiv and medRxiv.';
  }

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
