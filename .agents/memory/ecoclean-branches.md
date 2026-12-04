---
name: Sucursales y supervisores
description: Owner's multi-branch access model and preservation of existing operational history.
---

The owner chose “Sucursales por supervisor”: ADMIN manages multiple locations and assigns each supervisor and worker to one branch. Supervisors and tablets must not read or change another branch's orders, even by scanning a barcode or opening a direct link. ADMIN retains consolidated oversight.

**Why:** The requested locations are separate simultaneous operations, not a single global address that changes for everyone.

**How to apply:** Derive branch access on the server, independently of labels or client-supplied IDs. Moving a person must never move their old orders. Workers are assigned individually; changing a supervisor's branch does not silently transfer their workers or active timers.

Keep existing staff and sales in the original branch until ADMIN explicitly reassigns staff; do not guess historic locations from names or dates.

**Why:** The app operated with one shared location before multiple branches were requested, so older records contain no evidence supporting a different location.

**How to apply:** Preserve original order identities, prices, statuses and timing history when extending branch management. The ADMIN's selected operating branch controls new orders and invitations, not which historical sales they are allowed to see.
