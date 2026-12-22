import test from 'node:test';
import assert from 'node:assert/strict';
import { waitForRetry } from '../src/timing.js';

test('retry countdown uses a finite delay and reaches zero without network polling', async () => {
  const ticks = [];
  await waitForRetry(20, undefined, ms => ticks.push(ms));
  assert.ok(ticks[0] > 0);
  assert.equal(ticks.at(-1), 0);
  await assert.rejects(waitForRetry(-1), TypeError);
  await assert.rejects(waitForRetry(Infinity), TypeError);
});

test('Stop cancels the countdown and removes future ticks', async () => {
  const controller = new AbortController();
  let ticks = 0;
  const pending = waitForRetry(1000, controller.signal, () => ticks++);
  controller.abort();
  await assert.rejects(pending, error => error.name === 'AbortError');
  const stoppedAt = ticks;
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(ticks, stoppedAt);
  await assert.rejects(waitForRetry(1, controller.signal), error => error.name === 'AbortError');
});
