import assert from 'node:assert/strict';
import test from 'node:test';
import { slope, yearOverYear } from '../docs/metrics.js';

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
