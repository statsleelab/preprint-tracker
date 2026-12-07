import { drawChart, emptyChart } from './charts.js';
import { agreeingYears, calendarYears, chartTable, compact, completeMonths, completeYears, coverageIssues, fieldLabel, fixedMonthlyCohort,
  lastMonthComplete, monthName, number, percent, rateDecline, sameMonthLastYear, sharedGrowth, signedPercent,
  toCsv, yearOverYear } from './metrics.js?v=6';

const $ = id => document.getElementById(id);
const colors = {
  all: '#16443e', biorxiv: '#11766a', medrxiv: '#455f9e', unlinked: '#ccdeda',
  arxiv: '#a53042', ssrn: '#64508c', 'research-square': '#785331', chemrxiv: '#af5b15',
  psyarxiv: '#a24780', socarxiv: '#397b98', eartharxiv: '#62822a', techrxiv: '#554635',
  'preprints-org': '#96721f',
};
const dateFormat = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const date = value => dateFormat.format(new Date(`${value}T00:00:00Z`));
const ratio = ([hits, eligible]) => eligible ? percent(hits / eligible) : '—';
let snapshot;
let scopes;
let serverScopes;
let comparable;
let linkScopes = new Map();
let server = 'all';
let mode = 'annual';
let serverSet = 'comparable';
let milestone = false;
const issuesFor = scope => coverageIssues(scope, snapshot.through);
const names = list => new Intl.ListFormat('en').format(list.map(source => source.label));

function el(tag, content, className) {
  const element = document.createElement(tag);
  if (content !== undefined) element.textContent = content;
  if (className) element.className = className;
  return element;
}

function metric(label, value, context, flagged) {
  const card = el('div', undefined, flagged ? 'metric flagged' : 'metric');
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
  return { key: year, tick: `${year}${partial ? '*' : ''}`, full: `${year}${partial ? ' to date' : ''}`, partial };
}

function optionsFor(scope) {
  if (scope.id !== 'all') return [scope];
  return serverSet === 'all' ? serverScopes : comparable;
}

function issueText(scope, issue) {
  if (issue.kind === 'backfill') {
    return `Counts begin in ${monthName(issue.start.slice(0, 7))}. Earlier postings have not been collected yet; the server opened in ${issue.launched}.`;
  }
  if (issue.kind === 'registration') {
    return 'Counts are Crossref DOI registrations. The steep rise after 2020 probably reflects wider DOI registration as well as more postings.';
  }
  if (issue.kind === 'early') {
    return `Counts before ${issue.before} are incomplete: Crossref holds few records from the server's first years. Counts from ${issue.before} on are unaffected.`;
  }
  return `No new records since ${date(scope.through)}. The source feed appears to have stopped updating.`;
}

function issueBadge(scope, issue) {
  const label = issue.kind === 'backfill' ? `From ${monthName(issue.start.slice(0, 7))} only`
    : issue.kind === 'registration' ? 'DOI registrations'
      : issue.kind === 'early' ? `Thin before ${issue.before}` : 'Not updating';
  const badge = el('span', label, 'badge warn');
  badge.title = issueText(scope, issue);
  return badge;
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
  if (!byYear) return { key, tick: monthName(key), full: monthName(key) };
  const partial = sources.some(source => isPartialYear(key, source));
  return partial ? { key, tick: `${key}*`, full: `${key} · partial coverage`, partial } :
    { key, tick: String(key), full: String(key) };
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

function growthCohort(scope) {
  const sources = (scope.id === 'all' ? comparable : [scope]).filter(source => source.monthly);
  const monthRows = sources.map(source => completeMonths(source.monthly, source.through));
  if (scope.id !== 'all') return { sources, rows: monthRows[0] || [] };
  const latest = monthRows.map(rows => rows.at(-1)?.[0] || '').sort().at(-1);
  if (!latest) return { sources: [], rows: [] };
  const { indices, rows } = fixedMonthlyCohort(monthRows, '2019-12', latest);
  return { sources: indices.map(i => sources[i]), rows };
}

function renderVolume(scope) {
  const combined = scope.id === 'all';
  const sources = optionsFor(scope);
  const annualRows = sources.map(source => source.years.map(row => row.slice(0, 2)));
  const monthlySources = sources.filter(source => source.monthly);
  const monthRows = monthlySources.map(source => completeMonths(source.monthly, source.through));
  const yearly = sharedGrowth((combined ? comparable : sources).map(completeYears), year => year - 1);
  const monthCohort = growthCohort(scope);
  const monthly = sharedGrowth([monthCohort.rows], sameMonthLastYear);
  const totals = sumPeriods(annualRows);
  const [lastYear, thisYear] = totals.at(-1);
  const total = totals.reduce((sum, [, count]) => sum + count, 0);
  const firstYear = totals[0][0];
  const comparing = count => combined ? ` · ${count} servers` : '';
  const limited = serverScopes.length - comparable.length;
  const issues = combined ? [] : issuesFor(scope);
  const blocking = issues.some(issue => !issue.advisory);
  const flag = blocking ? ' · see the coverage note' : '';

  $('server-set').hidden = !combined;
  for (const button of $('server-set').querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.set === serverSet));
  }
  $('volume-caveat').hidden = combined ? serverSet !== 'all' : !issues.length;
  $('volume-caveat').textContent = combined
    ? `Coverage differs by server, so this view mixes posting activity with the date each history starts. ${limited} of ${serverScopes.length} servers are left out of the comparable totals; the coverage table says why. Growth figures use only ${names(comparable)}.`
    : issues.map(issue => issueText(scope, issue)).join(' ');
  $('volume-scope').textContent = combined
    ? serverSet === 'all'
      ? 'Every tracked server. A paper posted on two servers appears in both.'
      : `Combined totals use the ${comparable.length} servers with complete, current coverage: ${names(comparable)}.`
    : scope.source === 'Crossref'
      ? 'Counts use the posting metadata registered in Crossref.'
      : scope.id === 'arxiv'
        ? 'New submissions from the official arXiv monthly report.'
        : 'One count per first posting in the selected scope.';
  $('volume-metrics').replaceChildren(
    metric('Tracked postings', number(total), !combined ? `Since ${firstYear}`
      : serverSet === 'all' ? `All ${sources.length} servers · coverage varies`
        : `${sources.length} servers with full coverage · since ${firstYear}`),
    metric(`Posted in ${lastYear}`, number(thisYear),
      combined ? `${sources.length} servers · through each coverage date` : `Through ${date(scope.through)}`),
    metric('Annual growth', yearly ? signedPercent(yearly.rate) : '—',
      yearly ? `${yearly.key} vs. ${yearly.prior}${comparing(yearly.sources)}${flag}` : 'Two complete years required',
      yearly && blocking),
    metric('Monthly growth vs. last year', monthly ? signedPercent(monthly.rate) : '—',
      monthly ? `${monthName(monthly.key)} vs. ${monthName(monthly.prior)}${comparing(monthCohort.sources.length)}${flag}` : 'No matching months',
      monthly && blocking),
  );

  for (const button of $('periods').querySelectorAll('button')) {
    button.disabled = button.dataset.mode === 'monthly' && !monthRows.some(rows => rows.length);
    button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
  }

  const monthlyCumulative = mode === 'cumulative' && !combined &&
    scope.monthly?.reduce((sum, [, count]) => sum + count, 0) === total;
  const byYear = mode !== 'monthly' && !monthlyCumulative;
  const chartSources = byYear ? sources : monthlySources;
  const years = calendarYears(totals);
  const annualTotals = new Map(totals);
  const cumulativeRows = monthlyCumulative ? scope.monthly : years.map(year => [year, annualTotals.get(year) ?? null]);
  const hasMissingYears = totals.length < years.length;
  const periods = mode === 'cumulative' ? cumulativeRows.map(row => row[0])
    : byYear ? years : unionKeys(monthRows).slice(-36);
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
    const values = cumulativeRows.map(([, count]) => count === null ? null : (running += count));
    const label = !combined ? scope.label
      : serverSet === 'all' ? `All ${sources.length} tracked servers` : `${sources.length} comparable servers`;
    series = [{ label, color: seriesColor(scope), values, area: true }];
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
    annual: ['Preprints by year', hasMissingYears
      ? 'A blank year has no reported count. An asterisk marks partial coverage.'
      : 'An asterisk marks a year with partial coverage.'],
    monthly: ['Recent monthly postings', 'Up to 36 complete months for servers with monthly data.'],
    cumulative: ['Cumulative postings', monthlyCumulative
      ? 'Running total by month, including any current-month postings.'
      : hasMissingYears ? 'Running total of reported counts. Gaps mark years without data.'
        : 'Running total by year, including year-to-date counts.'],
  };
  [$('volume-title').textContent, $('volume-description').textContent] = titles[mode];
  legend($('volume-legend'), series);
  drawChart($('volume-chart'), { labels, series, aria: titles[mode][0], bar: mode === 'annual',
    format: number, tickFormat: compact, periodName: typeof periods[0] === 'number' ? 'year' : 'month' });
}

function renderGrowth(scope) {
  const chart = $('growth-chart');
  const coverage = $('growth-note');
  $('growth-legend').replaceChildren();
  coverage.textContent = '';

  const combined = scope.id === 'all';
  const cohort = growthCohort(scope);
  $('milestone').disabled = true;
  if (!cohort.sources.length) {
    emptyChart(chart, 'Choose a server with monthly counts to see year-over-year growth.');
    return;
  }
  const rows = cohort.rows;
  const growth = yearOverYear(rows).filter(([month]) => month >= '2020-12');
  const first = growth.findIndex(([, rate]) => rate !== null);
  if (first < 0) {
    emptyChart(chart, 'Year-over-year growth needs the same month in two consecutive years.');
    return;
  }

  const values = growth.slice(first);
  const counts = new Map(rows);
  const marker = values.findIndex(([month]) => month === '2022-11');
  $('milestone').disabled = marker < 0;
  const labels = values.map(([month, rate]) => ({
    key: month, tick: monthName(month), full: monthName(month),
    extra: rate === null ? '' : `${number(counts.get(month))} vs. ${number(counts.get(sameMonthLastYear(month)))} a year earlier`,
  }));
  const label = combined ? `Combined growth · ${cohort.sources.length} servers` : scope.label;
  const series = [{ label, color: seriesColor(scope),
    values: values.map(([, rate]) => rate) }];
  legend($('growth-legend'), series);
  drawChart(chart, { labels, series, height: 235,
    aria: 'Year-over-year change in monthly preprint postings',
    format: signedPercent, tickFormat: signedPercent, percentValues: true, periodName: 'month',
    milestone: milestone ? { index: marker, label: 'ChatGPT release' } : undefined });

  if (combined) {
    const latest = rows.at(-1)[0];
    const shares = cohort.sources.map(source => [source, new Map(source.monthly).get(latest) / rows.at(-1)[1]])
      .sort((left, right) => right[1] - left[1]);
    const [largest, share] = shares[0];
    coverage.textContent = `The combined line uses complete monthly data from ${names(cohort.sources)}. ` +
      `${largest.label} contributed ${percent(share)} of ${monthName(latest)} postings, so it drives this line. Choose a server above to see its own trend.`;
  }
}

function renderPublication(scope) {
  $('publication-scope').textContent = scope.id === 'all'
    ? 'Journal linkage and delay estimates for bioRxiv and medRxiv.'
    : `Source-reported journal links and publication delays for ${scope.label}.`;
  $('publication-unavailable').hidden = scope.publication_available;
  $('publication-content').hidden = !scope.publication_available;
  const outside = scope.publication_available ? false : renderLinkShare(scope);
  if (!scope.publication_available) {
    const category = scope.id.includes('/');
    if (!category) $('publication-scope').textContent = 'Journal publication tracking covers bioRxiv and medRxiv.';
    $('publication-unavailable').textContent = category
      ? 'The category reports disagree on cohort membership. Publication estimates are unavailable for this category.'
      : outside
        ? `Europe PMC records which ${scope.label} preprints have a published version. Delays and fixed-window rates are available for bioRxiv and medRxiv only.`
        : `Posting counts are available for ${scope.label}. Choose bioRxiv or medRxiv for journal linkage, delays, and publication rates.`;
    if (outside) $('publication-scope').textContent = `Published versions of ${scope.label} preprints, as matched by Europe PMC.`;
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
    ? 'Reported links for this category. Asterisks mark partial years, and gaps mark years without data.'
    : 'Links reported to date. Recent postings have had less time to acquire a link.';
  const cohorts = new Map(scope.years.map(row => [row[0], row]));
  const years = calendarYears(scope.years);
  const rawSeries = [
    { label: 'With journal link', color: colors.all, values: years.map(year => cohorts.get(year)?.[2] ?? null) },
    { label: 'Without recorded link', color: colors.unlinked, values: years.map(year => {
      const row = cohorts.get(year);
      return row ? row[1] - row[2] : null;
    }) },
  ];
  legend($('status-legend'), rawSeries);
  drawChart($('status-chart'), { labels: years.map(year => yearLabel(year, scope)), series: rawSeries,
    aria: 'Journal links by posting year', bar: true, format: number, tickFormat: compact, periodName: 'posting_year' });

  const km = scope.survival;
  drawChart($('survival-chart'), {
    labels: km.map(([month, , risk]) => ({
      key: month, tick: `${month}m`, full: `${month} months`, extra: `${number(risk)} still at risk after this point`,
    })),
    series: [{ label: 'Without a dated link', color: colors.all, area: true, values: km.map(row => row[1]) }],
    ticks: [0, .25, .5, .75, 1], aria: 'Estimated proportion without a dated journal link',
    format: percent, height: 240, stepped: true, percentValues: true, periodName: 'months_since_posting',
  });
  $('survival-note').textContent = scope.survival_median === null
    ? 'The estimated curve stays above 50% across the available follow-up.'
    : `The estimate reaches 50% at ${number(scope.survival_median)} days across full follow-up.`;

  const bands = ['0–6m', '6–12m', '12–24m', '24–36m', '36m+'];
  drawChart($('delay-chart'), {
    labels: bands.map(tick => ({ tick, full: tick.replace('m', ' months') })),
    series: [{ label: 'Dated links', color: colors.medrxiv, values: scope.delays }],
    aria: 'Distribution of observed publication delays', format: number, tickFormat: compact,
    height: 240, bar: true, periodName: 'months_to_publication',
  });
  $('delay-note').textContent = `${number(scope.delay_count)} dated links with a journal date on or after first posting.`;

  const decline = rateDecline(scope.years);
  $('rate-note').hidden = !decline;
  if (decline) {
    $('rate-note').textContent = `Recorded linkage is lower for the latest cohort: ${percent(decline.latest[1])} of ${decline.latest[0]} postings had a journal link within a year, against a median of ${percent(decline.median)} for the ${decline.from}–${decline.through} cohorts. A one-time audit found journal articles for many recent preprints without a recorded link, so most of this gap probably reflects missing links. `;
    const link = el('a', 'See the audit');
    link.href = 'methodology.html#linkage-trend';
    $('rate-note').append(link, '.');
  }

  $('fixed-metrics').replaceChildren(...scope.rates.map((rate, index) =>
    metric(`Within ${index + 1} ${index === 0 ? 'year' : 'years'}`, ratio(rate),
      `${number(rate[1])} with full follow-up`)));

  $('cohorts').replaceChildren(...years.toReversed().map(year => {
    const row = el('tr');
    const header = el('th', yearLabel(year, scope).full);
    header.scope = 'row';
    const cohort = cohorts.get(year);
    if (!cohort) {
      row.append(header, ...Array.from({ length: 5 }, () => el('td', '—')));
      return row;
    }
    const [, total, linked, rates] = cohort;
    row.append(header, el('td', number(total)), el('td', number(linked)));
    for (const rate of rates) {
      const value = el('td', ratio(rate));
      if (rate[1]) value.title = `${number(rate[0])} of ${number(rate[1])} preprints`;
      row.append(value);
    }
    return row;
  }));
}

// Link shares from Europe PMC for servers without a publication feed. Returns whether the panel is shown.
function renderLinkShare(scope) {
  const panel = $('link-share');
  const links = linkScopes.get(scope.id);
  const rows = links ? agreeingYears(links.years, scope.years) : [];
  panel.hidden = !rows.length;
  if (!rows.length) {
    delete $('link-chart').chart;
    return false;
  }
  const kept = new Map(rows.map(row => [row[0], row]));
  const years = calendarYears(rows);
  const series = [
    { label: 'With a published version', color: colors.all, values: years.map(year => kept.get(year)?.[2] ?? null) },
    { label: 'Without one', color: colors.unlinked, values: years.map(year => {
      const row = kept.get(year);
      return row ? row[1] - row[2] : null;
    }) },
  ];
  legend($('link-legend'), series);
  drawChart($('link-chart'), { labels: years.map(year => {
    const label = yearLabel(year, links);
    const row = kept.get(year);
    return row ? { ...label, extra: `${percent(row[2] / row[1])} with a published version` } : label;
  }), series, aria: 'Preprints with a published version by posting year', bar: true, format: number,
  tickFormat: compact, periodName: 'posting_year' });
  const complete = rows.filter(([year]) => !yearLabel(year, links).partial);
  const omitted = links.years.filter(([, total]) => total > 0).length - rows.length;
  const range = complete.length ? `Across ${complete[0][0]}–${complete.at(-1)[0]}, ${percent(
    complete.reduce((sum, row) => sum + row[2], 0) / complete.reduce((sum, row) => sum + row[1], 0))} of preprints have a published version. ` : '';
  $('link-note').textContent = `${range}Counts are Europe PMC's, through ${date(links.through)}. Shares are to date, so recent years have had less time to be published.` +
    (omitted ? ` ${omitted} ${omitted === 1 ? 'year is' : 'years are'} left out because Europe PMC's preprint count differs from ours by more than 10%.` : '');
  return true;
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
    const note = el('td', undefined, 'notes');
    const issues = issuesFor(scope);
    note.append(...(issues.length ? issues.map(issue => issueBadge(scope, issue)) : [el('span', 'Full history', 'badge')]));
    row.append(name, el('td', number(scope.total)), el('td', start),
      el('td', date(scope.through)), note, source);
    return row;
  });
  $('source-rows').replaceChildren(...rows);
  $('coverage-notes').replaceChildren(...serverScopes.flatMap(scope => issuesFor(scope).map(issue => {
    const item = el('li');
    item.append(el('strong', `${scope.label}. `), issueText(scope, issue));
    return item;
  })));
}

function populateFields() {
  const select = $('field');
  select.replaceChildren(option('All categories', ''));
  for (const source of ['biorxiv', 'medrxiv']) {
    if (server !== 'all' && server !== source) continue;
    const fields = snapshot.scopes.filter(scope => scope.server === source && scope.id !== source);
    if (!fields.length) continue;
    const group = el('optgroup');
    group.label = scopes.get(source).label;
    group.append(...fields.map(scope => option(fieldLabel(scope.label), scope.id)));
    select.append(group);
  }
  select.disabled = select.options.length === 1;
  if (select.disabled) select.options[0].textContent = 'Unavailable for this server';
}

function render() {
  const scope = scopes.get($('field').value || server);
  if (mode === 'monthly' && !optionsFor(scope).some(source => completeMonths(source.monthly, source.through).length)) {
    mode = 'annual';
  }
  if (scope.id === 'all') {
    const link = el('a', 'See data coverage');
    link.href = '#source-coverage';
    const stale = serverScopes.filter(source => issuesFor(source).some(issue => issue.kind === 'stale'));
    $('coverage').replaceChildren(`${serverScopes.length} servers · `,
      ...(stale.length ? [`${names(stale)} not updating · `] : []), link);
    $('status-dot').classList.toggle('warn', stale.length > 0);
  } else {
    $('status-dot').classList.toggle('warn', issuesFor(scope).some(issue => issue.kind === 'stale'));
    $('coverage').textContent = `Posting data through ${date(scope.through)} · UTC`;
  }
  renderVolume(scope);
  renderGrowth(scope);
  renderPublication(scope);
  for (const button of document.querySelectorAll('[data-download]')) button.disabled = !$(button.dataset.download).chart;
  syncUrl();
}

function syncUrl() {
  const params = new URLSearchParams();
  const [fieldServer, category] = $('field').value.split('/');
  if (fieldServer || server !== 'all') params.set('server', fieldServer || server);
  if (category) params.set('category', category);
  if (mode !== 'annual') params.set('view', mode);
  if (server === 'all' && serverSet === 'all') params.set('servers', 'all');
  if (milestone) params.set('mark', 'chatgpt');
  const query = params.toString();
  history.replaceState(null, '', `${location.pathname}${query ? `?${query}` : ''}${location.hash}`);
}

function restoreState() {
  const params = new URLSearchParams(location.search);
  const wanted = params.get('server');
  if (serverScopes.some(scope => scope.id === wanted)) server = wanted;
  $('server').value = server;
  populateFields();
  const category = `${server}/${params.get('category')}`;
  if (scopes.has(category)) $('field').value = category;
  if (['monthly', 'cumulative'].includes(params.get('view'))) mode = params.get('view');
  if (params.get('servers') === 'all') serverSet = 'all';
  milestone = params.get('mark') === 'chatgpt';
  $('milestone').checked = milestone;
}

function download(chartId) {
  const spec = $(chartId).chart;
  if (!spec) return;
  const scope = scopes.get($('field').value || server);
  const table = chartTable(spec);
  const csv = toCsv(table.header, table.rows);
  const link = el('a');
  link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  const subset = scope.id === 'all' && chartId !== 'growth-chart' && serverSet === 'comparable' ? 'comparable' : scope.id;
  link.download = `preprint-tracker-${chartId.replace('-chart', '')}-${subset.replaceAll(/[^a-z0-9]+/g, '-')}-${snapshot.through}.csv`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

async function loadSnapshot(file) {
  const response = await fetch(file, { cache: 'no-cache' });
  if (!response.ok) throw new Error(`${file} HTTP ${response.status}`);
  const payload = await response.json();
  if (payload.schema !== 1 || !payload.scopes?.length) throw new Error(`Unrecognized schema in ${file}`);
  return payload;
}

async function start() {
  const [primary, extended, links] = await Promise.allSettled(
    [loadSnapshot('data.json'), loadSnapshot('servers.json'), loadSnapshot('links.json')]);
  if (links.status === 'fulfilled') linkScopes = new Map(links.value.scopes.map(scope => [scope.id, scope]));
  if (primary.status === 'rejected') throw primary.reason;
  snapshot = primary.value;
  const extra = extended.status === 'fulfilled' ? extended.value.scopes : [];
  scopes = new Map([...snapshot.scopes, ...extra].map(scope => [scope.id, scope]));
  serverScopes = [scopes.get('biorxiv'), scopes.get('medrxiv'), ...extra];
  comparable = serverScopes.filter(scope => !issuesFor(scope).some(issue => !issue.advisory));
  $('server').append(...serverScopes.map(scope => option(scope.label, scope.id)));
  renderServerTable();

  const updated = $('updated');
  updated.dateTime = snapshot.updated_at;
  updated.textContent = new Intl.DateTimeFormat('en', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC',
  }).format(new Date(snapshot.updated_at)) + ' UTC';

  restoreState();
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
    render();
  });
  $('server-set').addEventListener('click', event => {
    const button = event.target.closest('[data-set]');
    if (!button) return;
    serverSet = button.dataset.set;
    render();
  });
  $('milestone').addEventListener('change', event => {
    milestone = event.target.checked;
    render();
  });
  document.addEventListener('click', event => {
    const button = event.target.closest('[data-download]');
    if (button) download(button.dataset.download);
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
