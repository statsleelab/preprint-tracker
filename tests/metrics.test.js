import assert from 'node:assert/strict';
import test from 'node:test';
import { agreeingYears, calendarYears, chartTable, completeMonths, coverageIssues, fieldLabel, fixedMonthlyCohort, rateDecline, sharedGrowth,
  toCsv, yearOverYear } from '../docs/metrics.js';
import { pointBand } from '../docs/charts.js';

test('growth uses matched months and excludes an incomplete trailing month', () => {
  const rows = [['2025-10', 10], ['2025-11', 20], ['2026-10', 15], ['2026-11', 50]];
  assert.deepEqual(yearOverYear(rows, '2026-11-26').at(-1), ['2026-10', 0.5]);
  assert.deepEqual(yearOverYear(rows, '2026-11-30').at(-1), ['2026-11', 1.5]);
});

test('closed-month comparisons leave the partial month out of the plotted data', () => {
  const rows = [['2026-10', 3000], ['2026-11', 3700], ['2026-12', 190]];
  assert.deepEqual(completeMonths(rows, '2026-12-01'), [['2026-10', 3000], ['2026-11', 3700]]);
  assert.deepEqual(completeMonths(rows, '2026-11-30'), [['2026-10', 3000], ['2026-11', 3700]]);
});

test('combined growth compares matching server coverage on both sides', () => {
  const series = [
    [[2024, 90], [2025, 100]],
    [[2024, 110], [2025, 125]],
    [[2025, 500]],
    [[2023, 30], [2024, 60]],
  ];
  assert.deepEqual(sharedGrowth(series, year => year - 1),
    { key: 2025, prior: 2024, rate: 0.125, sources: 2 });
});

test('line tooltip targets touch without overlapping at the plot edges', () => {
  assert.deepEqual(pointBand(50, 40, 50, 130), [50, 70]);
  assert.deepEqual(pointBand(90, 40, 50, 130), [70, 110]);
  assert.deepEqual(pointBand(130, 40, 50, 130), [110, 130]);
});

test('the annual axis keeps years that are missing from a category', () => {
  assert.deepEqual(calendarYears([[2021, 1], [2019, 544]]), [2019, 2020, 2021]);
});

test('a combined trend holds the source set constant across all months', () => {
  const series = [
    [['2025-11', 40], ['2025-12', 45], ['2026-01', 50]],
    [['2025-11', 2], ['2026-01', 90]],
    [['2025-11', 60], ['2025-12', 80], ['2026-01', 55]],
  ];
  assert.deepEqual(fixedMonthlyCohort(series, '2025-11', '2026-01'), {
    indices: [0, 2], rows: [['2025-11', 100], ['2025-12', 125], ['2026-01', 105]],
  });
});

test('coverage issues flag late histories, registration counts, and stalled feeds', () => {
  const kinds = scope => coverageIssues(scope).map(issue => issue.kind);
  assert.deepEqual(kinds({ id: 'arxiv', start: '1991-07-01', through: '2026-11-30', queried_through: '2026-12-05' }), []);
  assert.deepEqual(kinds({ id: 'biorxiv', through: '2026-12-05', monthly: [['2013-11', 60]] }), []);
  assert.deepEqual(kinds({ id: 'chemrxiv', start: '2024-11-01', through: '2026-12-05', queried_through: '2026-12-05' }), ['backfill']);
  assert.deepEqual(kinds({ id: 'chemrxiv', start: '2017-08-01', through: '2026-12-05', queried_through: '2026-12-05' }), []);
  assert.deepEqual(kinds({ id: 'ssrn', start: '1994-01-01', through: '2026-12-05', queried_through: '2026-12-05' }), ['registration']);
  assert.deepEqual(kinds({ id: 'techrxiv', start: '2019-10-01', through: '2026-03-06', queried_through: '2026-12-05' }), ['stale']);
  assert.deepEqual(coverageIssues({ id: 'psyarxiv', start: '2016-08-01', through: '2026-12-05', queried_through: '2026-12-05' }),
    [{ kind: 'early', before: 2019, advisory: true }]);
  const frozen = { id: 'eartharxiv', start: '2017-10-01', through: '2026-09-01', queried_through: '2026-09-01' };
  assert.deepEqual(coverageIssues(frozen, '2026-10-16').map(issue => issue.kind), []);
  assert.deepEqual(coverageIssues(frozen, '2026-10-17').map(issue => issue.kind), ['stale']);
  assert.deepEqual(coverageIssues({ id: 'biorxiv', through: '2026-08-01' }, '2026-12-05').map(issue => issue.kind), ['stale']);
});

test('category labels keep acronyms and lower-case joining words', () => {
  assert.equal(fieldLabel('Hiv Aids'), 'HIV/AIDS');
  assert.equal(fieldLabel('Animal Behavior And Cognition'), 'Animal Behavior and Cognition');
  assert.equal(fieldLabel('The History Of Science'), 'The History of Science');
});

test('a rate decline compares the latest eligible cohort with the median of earlier ones', () => {
  const row = (year, hits, eligible) => [year, eligible, hits, [[hits, eligible], [0, 0], [0, 0]]];
  assert.deepEqual(rateDecline([row(2017, 900, 1000), row(2018, 600, 1000), row(2019, 550, 1000),
    row(2021, 400, 1000), row(2022, 0, 0)]),
  { latest: [2021, 0.4], median: 0.6, from: 2017, through: 2019 });
  assert.equal(rateDecline([row(2018, 500, 1000), row(2019, 510, 1000), row(2020, 500, 1000), row(2021, 520, 1000)]), null);
  assert.equal(rateDecline([row(2019, 600, 1000), row(2020, 400, 1000)]), null);
  assert.equal(rateDecline([row(2017, 90, 100), row(2018, 90, 100), row(2019, 90, 100), row(2020, 10, 100)]), null);
});

test('chart tables use machine-readable periods, percentages, and a coverage flag', () => {
  assert.deepEqual(chartTable({
    labels: [{ key: '2025-11', full: 'Nov 2025' }, { key: '2025-12', full: 'Dec 2025' }],
    series: [{ label: 'arXiv', values: [0.69374, null] }], percentValues: true,
  }), { header: ['period', 'arXiv (%)'], rows: [['2025-11', 69.37], ['2025-12', null]] });
  assert.deepEqual(chartTable({
    periodName: 'year', labels: [{ key: 2025, full: '2025' }, { key: 2026, full: '2026 · partial coverage', partial: true }],
    series: [{ label: 'bioRxiv', values: [10, 4] }, { label: 'medRxiv', values: [3, 1] }],
  }), { header: ['year', 'bioRxiv', 'medRxiv', 'partial_coverage'], rows: [[2025, 10, 3, 'no'], [2026, 4, 1, 'yes']] });
});

test('outside link counts are kept only where the cohort sizes agree', () => {
  const links = [[2019, 700, 300], [2020, 1000, 400], [2021, 1090, 400], [2022, 1500, 500], [2023, 0, 0], [2024, 50, 10]];
  const ours = [[2019, 1000], [2020, 1000], [2021, 1000], [2022, 1000], [2023, 1000]];
  assert.deepEqual(agreeingYears(links, ours), [[2020, 1000, 400], [2021, 1090, 400]]);
});

test('CSV export quotes cells that contain separators', () => {
  assert.equal(toCsv(['period', 'a, b'], [['2025', 1], ['2026 "to date"', null]]),
    'period,"a, b"\n2025,1\n"2026 ""to date""",\n');
});
