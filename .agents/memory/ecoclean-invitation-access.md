---
name: Worker invitation access
description: Accepted invitations can leave the user role unset; diagnose actual metadata before assuming the wrong session.
---

Treat accepted invitations and account roles as separate states. In this project an accepted OPERADOR invitation was observed alongside a verified account with no public role; the legacy fallback then presented that worker as a supervisor.

**Why:** Repeated instructions to sign out or accept the email again did not repair the missing authorization state.

**How to apply:** For worker access failures inspect the account role and accepted invitation together, not just the browser's signed-in state. Recover a missing role only from a server-issued accepted invitation matching the verified primary email; never overwrite an explicit role from historical invitations. Keep invitation parameters through account switching and send worker authentication back to the independent tablet portal.

Clear the previous account's query cache before mounting authenticated child queries, not in an effect after those queries start.

**Why:** Clearing the cache on the initial identity resolution aborted an in-flight permissions request and left direct sign-in/worker navigation loading indefinitely, even with the correct role.

**How to apply:** Gate query consumers until the cache belongs to the resolved identity. Verify full-page entry as well as navigation from the public home; the latter can hide this race.

Keep the main administrative sign-in reachable while an operator session is active, with an explicit account-switch action rather than an automatic return to the tablet.

**Why:** The owner uses the same browser to review both portals; a dashboard link alone could not escape the operator-to-tablet redirect.

**How to apply:** Administrative destinations may offer switching accounts, but must never grant an operator administrative permissions. Switching sessions must preserve the tablet's existing device binding.
