const roles = ["ADMIN", "SUPERVISOR", "CAJERO", "OPERADOR"] as const;
export type InvitationRole = typeof roles[number];

export function isAssignedRole(role: unknown): role is InvitationRole {
  return typeof role === "string" && roles.includes(role as InvitationRole);
}

// Only server-issued, accepted invitations for the verified primary email count.
// An explicit account role always wins over historical invitations.
export function acceptedInvitationRole(
  currentRole: unknown,
  email: string,
  verified: boolean,
  invitations: Array<{ emailAddress: string; status: string; publicMetadata: Record<string, unknown> | null }>,
): InvitationRole | null {
  if (currentRole != null || !verified || !email) return null;
  const invitation = invitations.find((item) =>
    item.status === "accepted" &&
    item.emailAddress.toLowerCase() === email.toLowerCase() &&
    isAssignedRole(item.publicMetadata?.role),
  );
  return invitation ? invitation.publicMetadata!.role as InvitationRole : null;
}
