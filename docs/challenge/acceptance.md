# How to test the cold-start catalog

**Decision, 2026-11-21.** The baseline review selected REL05-BP01. A successful request for the homepage can coexist with an empty earthquake catalog. The failure experiment measures what a first-time visitor can actually explore. This document defines targets before implementation. Measured results belong in the evidence record.

## Experiment

Use the same pinned browser, renderer, fixture, clock policy, default feed, and map service for both revisions. Serve the original from Git commit `530d8a444a57dff7921502f2ad38db0de67ce4df`. Open a fresh browser context for each trial. Intercept USGS requests inside that browser. Keep the map available and route external dependencies to local fixtures. For the post-change experiment, provide a previously validated same-origin snapshot for the selected feed, as scheduled ingestion would. Record all substitutions. Synthetic features exist only in the test harness.

The numerator for **successful cold catalog loads** is the number of fresh contexts that display the expected records, can change the magnitude filter, and can open event details. The denominator is all attempted contexts. Record time from navigation until data becomes usable. An unavailable result has no time to usable catalog. Record its time to the terminal error state separately.

| Condition | Acceptance criterion |
|---|---|
| Healthy source | All three windows support real map layers, events, filters and details. A successful current response is identified as live. |
| Initial upstream outage | First reproduce the original behavior. With a valid, age-acceptable snapshot, at least three out of three fresh contexts can explore records and see a persistent cached-data warning and the source generation time. |
| Invalid or older source | Reject malformed payloads. A failed or older ingestion cannot overwrite a newer validated snapshot. Verify by inspecting the stored object or the storage test double. |
| Unacceptable snapshot | A missing, wrong-window, stale, invalid or materially future-dated fallback yields a terminal unavailable state when the live feed also fails. Clear misleading data and allow retry. |
| Recovery | Restore a valid live response in the same session. Refresh, observe the source switch, confirm the new records, and exercise the filter again. |
| Release safety | Preserve the private origin, existing URLs and map features. A site deployment must leave snapshots intact. The writer must have only the storage and logging permissions it needs. |

## Architectural constraint

A cache populated by a successful request in the same browser cannot help a first-time visitor during an upstream outage. Prepare a validated fallback independently of visitors and expose it through the existing HTTPS distribution. Use the USGS feed-generation timestamp for freshness. Distinguish it from retrieval time and event time.

The experiment isolates feed availability. It does not estimate outage frequency, worldwide availability, Amazon Location uptime, emergency-warning latency, or the success of an AWS production deployment.
