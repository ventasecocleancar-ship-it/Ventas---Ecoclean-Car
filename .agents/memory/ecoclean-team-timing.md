---
name: EcoClean team timing
description: Estimate adjustment when a second worker joins an active vehicle service.
---

Treat the service estimate as single-worker time. With two workers, use two-thirds of the remaining single-worker estimate: one hour becomes 40 minutes when both start together. If a helper joins after work has begun, keep the original start timestamp and apply the two-thirds factor only to the remaining estimate.

**Why:** The owner specified that a 60-minute service should take about 40 minutes with two workers and wants to record a helper joining during the same tablet session.

**How to apply:** Keep actual elapsed time based on the server-recorded start. Recalculate the ETA when the second worker is recorded, and show that revised ETA consistently to both the worker and customer.
