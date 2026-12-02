import assert from 'node:assert/strict';
import test from 'node:test';
import { completeMonths, sharedGrowth, slope, yearOverYear } from '../docs/metrics.js';
import { pointBand } from '../docs/charts.js';

test('growth uses matched months and excludes an incomplete trailing month', () => {
  const rows = [['2025-10', 10], ['2025-11', 20], ['2026-10', 15], ['2026-11', 50]];
  assert.deepEqual(yearOverYear(rows, '2026-11-26').at(-1), ['2026-10', 0.5]);
  assert.deepEqual(yearOverYear(rows, '2026-11-30').at(-1), ['2026-11', 1.5]);
});

test('equal-window linear trend uses all 24 observations', () => {
  const rows = Array.from({ length: 24 }, (_, i) => {
    const year = 2022 + Math.floor(i / 12);
    const month = String(i % 12 + 1).padStart(2, '0');
    return [`${year}-${month}`, 2000 + 12 * i];
  });
  assert.equal(slope(rows, '2022-01', '2023-12'), 12);
  assert.equal(slope(rows.slice(1), '2022-01', '2023-12'), null);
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
