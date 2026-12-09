import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePhone } from '../../shared/utils/phone.js';

test('chuẩn hóa số điện thoại Việt Nam',()=>{
  for (const input of ['0912345678','0912.345.678','+84 (912) 345 678','0084912345678']) {
    assert.equal(normalizePhone(input),'0912345678');
  }
  assert.equal(normalizePhone('028 1234 5678'),'02812345678');
  for (const input of ['+1 912345678','0912345abc','abc','001234','+84 0123 456 789',null]) {
    assert.equal(normalizePhone(input),null);
  }
});
