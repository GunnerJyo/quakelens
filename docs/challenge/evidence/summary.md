# Controlled browser comparison

Run started 2026-11-21T16:13:57.532Z. The fixed application clock was 2026-11-21T15:00:00.000Z.

| Revision | Initial condition | Usable catalogs | Median time to usable catalog |
|---|---|---:|---:|
| baseline | healthy | 3/3 | 674 ms |
| baseline | outage | 0/3 | — |
| improved | healthy | 3/3 | 433 ms |
| improved | outage | 3/3 | 484 ms |

All 30 browser trials completed. Conditions and per-trial assertions are recorded in results.json. Measurements include the local renderer and polling overhead.

This was an isolated local experiment with an explicitly synthetic four-event catalog and a local map grid. No browser request was forwarded. This establishes behavior under the injected faults. Production availability, real service latency and Lambda execution are outside this experiment.
