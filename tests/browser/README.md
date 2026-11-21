# Catalog availability in an isolated browser

The same Playwright harness loads the baseline at Git commit `530d8a444a57dff7921502f2ad38db0de67ce4df` and the candidate files in `site/`. It executes MapLibre GL JS 5.12.0, including the WebGL renderer and GeoJSON worker. It accepts a catalog as usable only after the requested feed's event rows, two distinct map points, and a cluster are visible in a fresh browser context.

## Reproduce the comparison

Use Node.js 22+, Git, npm, and a local Chromium browser. The checkout must contain the baseline commit. From this directory on Windows, run the following commands.

```powershell
npm ci --ignore-scripts --no-audit --no-fund
npm test -- --browser 'C:\Program Files\Google\Chrome\Application\chrome.exe' --out ./run-results
```

The same runner accepts a different Chrome/Chromium executable through `--browser` or `BROWSER_PATH`. If the Playwright-managed Chromium is installed, omit that option. Use `--trials 10` for more cold contexts per primary condition or `--baseline-only` to run just the original version. The default output directory is `run-results/`. Package installation requires network access. The browser experiment can run offline.

## Controls and fixtures

The runner reads baseline assets with `git show`. It hashes those assets, the candidate files, and the fixture for the result record. Both versions share one browser executable, viewport, UTC time zone, language, software WebGL renderer, test map, and fixture generator. Every trial starts with an empty browser context. The healthy/outage order and revision order both alternate across trials. Browser process warm-up and local scheduling can affect timing.

`fixture.geojson` contains **four synthetic test events**. The fixture generator supplies the chosen day, week, or month feed URL and marks each event's place with the period and source. The current fixture's highest magnitude is 5.9. The cached fixture's highest magnitude is 5.5. This lets the browser assertions distinguish fresh data, the right fallback period, and successful recovery. Synthetic event-detail URLs use the required USGS host. The test never visits them.

Playwright freezes JavaScript's wall clock at 2026-11-21 15:00 UTC for both revisions. Animation frames, monotonic performance timers, and network failure handling continue to advance. The usual live fixture is two minutes old and the usual snapshot is 30 minutes old. Snapshot age is measured from USGS generation, and the fixture includes schema version, feed, and retrieval timestamp.

Every HTTP request is intercepted. The local runtime, CSS, app files, and `style.json` are served from the harness. The dummy Location key selects the intercepted map descriptor. The local style draws a grid without external tiles. Font ranges are served empty, so the test checks cluster geometry and feature counts. It does not evaluate basemap labels. An observer retains the real map instance for read-only feature queries. The application performs filtering, source updates, and popup rendering.

## Cases

| Injected condition | Observable behavior under test |
|---|---|
| Healthy USGS response | Updated catalog, distinct rendered points and cluster, cluster-click zoom, selected period, event filter, strongest event, clickable popup and correct depth/link |
| USGS connection refusal, valid snapshot | Baseline cold-load outcome, candidate fallback, visible cached warning and exact source time, all three windows, working event interactions |
| Structurally invalid live JSON | Baseline acceptance of an empty invalid feed, candidate rejection and validated fallback |
| Live and snapshot unavailable | Terminal unavailable state, no stale rows or map features, Refresh enabled |
| Snapshot 61 minutes old | Rejection beyond the 60-minute limit |
| Recovery in the same tab | Restore live route and click Refresh. A 5.5 threshold survives and the newer source time and 5.9 event replace the prior response. Fail both routes again and verify only the previously successful window reports its last usable timestamp |
| Age and clock boundaries | Compare 15- and 16-minute live feeds, a 60-minute snapshot, and live feeds generated five and six minutes in the future |

The paired run makes 30 fresh contexts by default. Each revision gets three healthy and three initial-outage trials, plus one trial per additional scenario. Time to usable catalog starts at navigation and ends at the first sample satisfying the map and list checks. The outage status time and recovery timing use the same browser's performance clock. The runner rejects unexpected HTTP requests and uncaught page errors and records each matching feed and snapshot request. The screenshot legend is added after measurement.

The result directory contains `results.json`, `summary.md`, and labeled genuine screenshots. The committed run is in [challenge evidence](../../docs/challenge/evidence/). Production USGS, Amazon Location, the deployed site, and the cloud snapshot writer are outside this browser experiment. The publisher has separate unit tests.
