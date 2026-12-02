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

export function slope(rows, from, through) {
  const sample = rows.filter(([month]) => month >= from && month <= through);
  const start = monthIndex(from);
  if (sample.length !== 24 || sample.some(([month], i) => monthIndex(month) !== start + i)) return null;
  const center = (sample.length - 1) / 2;
  const weight = sample.reduce((sum, [, value], i) => sum + (i - center) * value, 0);
  const spread = sample.reduce((sum, _, i) => sum + (i - center) ** 2, 0);
  return weight / spread;
}
