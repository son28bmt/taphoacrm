import test from 'node:test';
import assert from 'node:assert/strict';
import { nextStatuses } from '../../shared/utils/request-status.js';
import { dateRange } from '../../shared/utils/dates.js';

test('bảng chuyển trạng thái và điều kiện mở lại',()=>{
  assert.deepEqual(nextStatuses('NEW','SALE'),['WORKING','LOST']);
  assert.deepEqual(nextStatuses('WORKING','SALE'),['QUOTED','WON','LOST']);
  assert.deepEqual(nextStatuses('QUOTED','SALE'),['WORKING','WON','LOST']);
  assert.deepEqual(nextStatuses('WON','SALE'),[]);
  assert.deepEqual(nextStatuses('LOST','ADMIN'),['WORKING']);
});
test('bộ lọc theo ngày Việt Nam và ngày không hợp lệ',()=>{
  const range=dateRange('2026-12-08','2026-12-08');
  assert.equal(range.gte.toISOString(),'2026-12-07T17:00:00.000Z');
  assert.equal(range.lt.toISOString(),'2026-12-08T17:00:00.000Z');
  assert.throws(()=>dateRange('2026-02-30'));
  assert.throws(()=>dateRange('2026-10-03','2026-10-02'));
});
