import { test } from 'node:test';
import assert from 'node:assert/strict';
import { acceptedInvitationRole } from '../src/lib/invitation-role.ts';

const accepted = {
  emailAddress: 'worker@example.test',
  status: 'accepted',
  publicMetadata: { role: 'OPERADOR' },
};

test('restores the role from an accepted invitation for the verified email', () => {
  assert.equal(acceptedInvitationRole(undefined, 'WORKER@example.test', true, [accepted]), 'OPERADOR');
});

test('never overwrites an explicitly assigned role', () => {
  for (const role of ['ADMIN', 'SUPERVISOR', 'OPERADOR', 'CAJERO', 'REVOKED', '']) {
    assert.equal(acceptedInvitationRole(role, accepted.emailAddress, true, [accepted]), null);
  }
});

test('ignores unverified, mismatched and empty email addresses', () => {
  assert.equal(acceptedInvitationRole(undefined, accepted.emailAddress, false, [accepted]), null);
  assert.equal(acceptedInvitationRole(undefined, 'other@example.test', true, [accepted]), null);
  assert.equal(acceptedInvitationRole(undefined, '', true, [accepted]), null);
});

test('does not provision from pending, revoked or invalid-role invitations', () => {
  for (const status of ['pending', 'revoked']) {
    assert.equal(acceptedInvitationRole(null, accepted.emailAddress, true, [{ ...accepted, status }]), null);
  }
  assert.equal(acceptedInvitationRole(null, accepted.emailAddress, true, [{
    ...accepted, publicMetadata: { role: 'unknown' },
  }]), null);
});
