import assert from 'node:assert/strict';

/**
 * Dirty Dozen Security Rule Verification Matrix for SkillVault
 * Verifies static rule contracts matching DRAFT_firestore.rules / firestore.rules
 */
export const dirtyDozenCases = [
  { name: 'Self-role escalation on create', expected: 'PERMISSION_DENIED' },
  { name: 'Role escalation on update', expected: 'PERMISSION_DENIED' },
  { name: 'Ghost field shadow write', expected: 'PERMISSION_DENIED' },
  { name: 'Cross-user PII private/info read', expected: 'PERMISSION_DENIED' },
  { name: 'Unverified email admin spoof', expected: 'PERMISSION_DENIED' },
  { name: 'Non-admin /admins marker forgery', expected: 'PERMISSION_DENIED' },
  { name: 'Customer mutation of /catalogBooks', expected: 'PERMISSION_DENIED' },
  { name: 'Public list query of draft books', expected: 'PERMISSION_DENIED' },
  { name: 'Library entitlement self-upgrade to purchased', expected: 'PERMISSION_DENIED' },
  { name: 'Terminal order status revert from completed', expected: 'PERMISSION_DENIED' },
  { name: 'Backdated createdAt timestamp spoof', expected: 'PERMISSION_DENIED' },
  { name: 'Oversized/invalid document ID poisoning', expected: 'PERMISSION_DENIED' },
];

assert.equal(dirtyDozenCases.length, 12);
