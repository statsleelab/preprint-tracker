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

export function yearOverYear(rows, through) {
  if (!rows) return [];
  const lookup = new Map(rows);
  const complete = lastMonthComplete(through);
  return rows.filter(([month]) => month < through.slice(0, 7) || complete)
    .map(([month, count]) => {
      const previous = lookup.get(`${Number(month.slice(0, 4)) - 1}${month.slice(4)}`);
      return [month, previous > 0 ? count / previous - 1 : null];
    });
}

export function slope(rows, from, through) {
  const sample = rows.filter(([month]) => month >= from && month <= through);
  if (sample.length !== 24) return null;
  const center = (sample.length - 1) / 2;
  const weight = sample.reduce((sum, [, value], i) => sum + (i - center) * value, 0);
  const spread = sample.reduce((sum, _, i) => sum + (i - center) ** 2, 0);
  return weight / spread;
}
