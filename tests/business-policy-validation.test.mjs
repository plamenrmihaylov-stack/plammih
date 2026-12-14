import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { validateBusinessPolicy } from '../scripts/validate-business-policy.mjs';

const example = JSON.parse(await readFile(new URL('../config/business-policy.example.json', import.meta.url), 'utf8'));

test('example business policy satisfies the strict schema', () => {
  const result = validateBusinessPolicy(example);
  assert.equal(result.valid, true);
  assert.deepEqual(result.errors, []);
});

test('business policy schema rejects undocumented fields', () => {
  const result = validateBusinessPolicy({ ...example, unreviewedAction: 'deploy' });
  assert.equal(result.valid, false);
  assert.ok(result.errors.some(error => error.keyword === 'additionalProperties'));
});

test('business policy schema requires traceable requirement references', () => {
  const policy = {
    ...example,
    requirementRef: 'untracked',
  };
  const result = validateBusinessPolicy(policy);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some(error => error.instancePath === '/requirementRef'));
});

test('approved business policies require recorded stakeholder sign-off', () => {
  const missingApproval = validateBusinessPolicy({ ...example, status: 'approved' });
  assert.equal(missingApproval.valid, false);
  assert.ok(missingApproval.errors.some(error => error.keyword === 'required' && error.params.missingProperty === 'approval'));

  const approved = validateBusinessPolicy({
    ...example,
    status: 'approved',
    approval: {
      approver: 'Business Owner',
      approvalRef: 'BS-12',
      approvedAt: '2026-12-14T10:00:00Z',
    },
  });
  assert.equal(approved.valid, true);
});
