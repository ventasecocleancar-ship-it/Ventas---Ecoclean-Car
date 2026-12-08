---
name: EcoClean team timing
description: Estimate adjustment when a second worker joins an active vehicle service.
---

Configure a separate single-worker estimate for small, medium, and large vehicles. An order snapshots the estimate matching its vehicle size. With two workers, use two-thirds of the remaining single-worker estimate: one hour becomes 40 minutes when both start together. If a helper joins after work has begun, keep the original start timestamp and apply the two-thirds factor only to the remaining estimate.

**Why:** The owner specified that service durations differ by vehicle size and that a 60-minute service should take about 40 minutes with two workers.

**How to apply:** At order creation, select and preserve the matching size-based estimate. Keep actual elapsed time based on the server-recorded start. Recalculate the ETA when the second worker is recorded, and show that revised ETA consistently to both the worker and customer.
