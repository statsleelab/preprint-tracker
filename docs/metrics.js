export const monthName = key => new Intl.DateTimeFormat('en', {
  year: 'numeric', month: 'short', timeZone: 'UTC',
}).format(new Date(`${key}-01T00:00:00Z`));

export const number = new Intl.NumberFormat('en').format;
export const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format;
export const percent = new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 1 }).format;
export const signedPercent = new Intl.NumberFormat('en', {
  style: 'percent', maximumFractionDigits: 1, signDisplay: 'exceptZero',
}).format;

export function lastMonthComplete(through) {
  const latest = new Date(`${through}T00:00:00Z`);
  latest.setUTCDate(latest.getUTCDate() + 1);
  return latest.getUTCDate() === 1;
}

export function completeMonths(rows, through) {
  const cutoff = through.slice(0, 7);
  const complete = lastMonthComplete(through);
  return (rows || []).filter(([month]) => month < cutoff || (month === cutoff && complete));
}

export function sameMonthLastYear(month) {
  return `${Number(month.slice(0, 4)) - 1}${month.slice(4)}`;
}

export function yearOverYear(rows, through) {
  const months = through ? completeMonths(rows, through) : rows;
  const lookup = new Map(months);
  return months
    .map(([month, count]) => {
      const previous = lookup.get(sameMonthLastYear(month));
      return [month, previous > 0 ? count / previous - 1 : null];
    });
}

export function calendarYears(rows) {
  if (!rows.length) return [];
  const years = rows.map(([year]) => year);
  const first = Math.min(...years);
  return Array.from({ length: Math.max(...years) - first + 1 }, (_, i) => first + i);
}

export function completeYears(scope) {
  const lastYear = Number(scope.through.slice(0, 4));
  const firstMonth = scope.start || scope.monthly?.[0]?.[0];
  const initialPartial = firstMonth && firstMonth.slice(5, 7) !== '01';
  const firstYear = initialPartial ? Number(firstMonth.slice(0, 4)) + 1 : -Infinity;
  return scope.years.filter(([year]) => year >= firstYear &&
    (year < lastYear || (year === lastYear && scope.through.endsWith('-12-31'))));
}

export function sharedGrowth(series, priorPeriod) {
  if (!series.length) return null;
  const samples = series.map(rows => new Map(rows));
  const keys = new Set(series.flatMap(rows => rows.map(([key]) => key)));
  for (const key of [...keys].sort().reverse()) {
    const prior = priorPeriod(key);
    const matched = samples.filter(sample => sample.has(key) && sample.has(prior));
    const count = matched.reduce((sum, sample) => sum + sample.get(key), 0);
    const baseline = matched.reduce((sum, sample) => sum + sample.get(prior), 0);
    if (baseline > 0) return { key, prior, rate: count / baseline - 1, sources: matched.length };
  }
  return null;
}

function monthIndex(key) {
  const [year, month] = key.split('-').map(Number);
  return year * 12 + month - 1;
}

export function fixedMonthlyCohort(series, from, through) {
  const first = monthIndex(from);
  const months = Array.from({ length: Math.max(0, monthIndex(through) - first + 1) }, (_, i) => {
    const index = first + i;
    return `${Math.floor(index / 12)}-${String(index % 12 + 1).padStart(2, '0')}`;
  });
  const lookups = series.map(rows => new Map(rows));
  const indices = months.length ? lookups.flatMap((lookup, i) =>
    months.every(month => lookup.has(month)) ? [i] : []) : [];
  const rows = indices.length ? months.map(month => [
    month, indices.reduce((sum, i) => sum + lookups[i].get(month), 0),
  ]) : [];
  return { indices, rows };
}

const DAY = 86_400_000;

// The year each server opened, for sources whose collected history may start later.
export const launchYears = {
  'research-square': 2018, chemrxiv: 2017, psyarxiv: 2016, socarxiv: 2016, 'preprints-org': 2016,
};

// Servers whose first years are thin in Crossref. Later years are unaffected.
export const incompleteBefore = { psyarxiv: 2019, socarxiv: 2019 };

// Reasons to read a server's counts with care. Advisory issues do not remove it from combined totals.
export function coverageIssues(scope, asOf = '') {
  const issues = [];
  const start = scope.start || (scope.monthly?.[0] ? `${scope.monthly[0][0]}-01` : null);
  const launched = launchYears[scope.id];
  if (launched && start && Number(start.slice(0, 4)) > launched) issues.push({ kind: 'backfill', launched, start });
  if (scope.id === 'ssrn') issues.push({ kind: 'registration' });
  const before = incompleteBefore[scope.id];
  if (before && start && Number(start.slice(0, 4)) < before) issues.push({ kind: 'early', before, advisory: true });
  // Compare with the snapshot date as well, so a feed that fails without advancing its query date is caught.
  const reference = [scope.queried_through, asOf].filter(Boolean).sort().at(-1);
  if (reference && (Date.parse(reference) - Date.parse(scope.through)) / DAY > 45) issues.push({ kind: 'stale' });
  return issues;
}

const acronyms = [[/\bHiv Aids\b/g, 'HIV/AIDS']];

export function fieldLabel(label) {
  return acronyms.reduce((text, [pattern, value]) => text.replace(pattern, value), label)
    .replace(/(?!^)\b(And|Of|The|In)\b/g, word => word.toLowerCase());
}

// The latest eligible cohort's first fixed-window rate against the median of the earlier eligible cohorts.
export function rateDecline(years, minimum = 1000) {
  const eligible = years.filter(row => row[3]?.[0]?.[1] >= minimum)
    .map(row => [row[0], row[3][0][0] / row[3][0][1]]);
  if (eligible.length < 4) return null;
  const latest = eligible.at(-1);
  const earlier = eligible.slice(0, -1);
  const rates = earlier.map(row => row[1]).sort((left, right) => left - right);
  const middle = rates.length / 2;
  const median = rates.length % 2 ? rates[Math.floor(middle)] : (rates[middle - 1] + rates[middle]) / 2;
  return median - latest[1] >= 0.05 ? { latest, median, from: earlier[0][0], through: earlier.at(-1)[0] } : null;
}

// Posting years where an outside source's cohort size agrees with ours, so its link share is comparable.
export function agreeingYears(linkYears, ourYears, tolerance = 0.1) {
  const ours = new Map(ourYears.map(row => [row[0], row[1]]));
  return linkYears.filter(([year, total]) => total > 0 && ours.get(year) > 0 &&
    Math.abs(total / ours.get(year) - 1) <= tolerance);
}

// Chart data as a table with machine-readable periods. Rates are written as percentages.
export function chartTable(spec) {
  const scale = value => value === null || value === undefined ? null
    : spec.percentValues ? Math.round(value * 10000) / 100 : value;
  const flagged = spec.labels.some(label => label.partial);
  const header = [spec.periodName || 'period',
    ...spec.series.map(line => spec.percentValues ? `${line.label} (%)` : line.label),
    ...(flagged ? ['partial_coverage'] : [])];
  const rows = spec.labels.map((label, i) => [label.key ?? label.full,
    ...spec.series.map(line => scale(line.values[i])), ...(flagged ? [label.partial ? 'yes' : 'no'] : [])]);
  return { header, rows };
}

export function toCsv(header, rows) {
  const cell = value => value === null || value === undefined ? ''
    : /[",\n]/.test(String(value)) ? `"${String(value).replaceAll('"', '""')}"` : String(value);
  return [header, ...rows].map(row => row.map(cell).join(',')).join('\n') + '\n';
}
