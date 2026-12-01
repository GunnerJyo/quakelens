# QuakeLens Resilience

**Latest full review · December 1, 2026.** A second AWS Agent Toolkit review confirmed the fallback in the implemented source. In a fresh run, three of three new browser sessions recovered from a simulated USGS outage. Median time to a usable catalog was 551 ms. The original revision recovered in zero of three sessions. [December 1 review record](review-2026-12-01.json) · [December 1 browser trials](evidence/browser-2026-12-01.json)

QuakeLens's original CloudFront site could load during a USGS outage while the visitor's catalog stayed empty. The official Agent Toolkit review surfaced **REL05-BP01**. This branch makes the feed a recoverable dependency for first-time visitors. In a controlled initial-load outage, usable catalogs went from **0/3 to 3/3**. Both revisions displayed usable catalogs in all three healthy controls.

| Artifact | What it establishes |
|---|---|
| [Sanitized review provenance](review-provenance.json) | Exact skill invocation, AWS plugin version and upstream commit, original Git tree, live framework inventory, finding, evidence and dates. |
| [Acceptance criteria](acceptance.md) | The preimplementation definition of a usable catalog, expiration and safe failure. |
| [Measured comparison](evidence/summary.md) and [per-trial JSON](evidence/results.json) | Actual cold contexts, browser and asset versions, test conditions, timing and functional outcomes. The JSON includes both source revisions' asset hashes. |
| [Browser reproduction](../../tests/browser/README.md) | One command drives the original Git revision and the current files under identical local conditions. |
| [Source compatibility](evidence/source-compatibility.json) | Three real USGS feeds passed through the exact writer into in-memory storage and then through the browser validator. |
| [Local verification record](evidence/verification.json) | Unit and infrastructure results, local release checks, secret-pattern scan and comparison of tested assets against final files. |
| [Deployment, IAM and rollback](operations.md) and [incremental costs](cost.md) | Resource changes, required account checks, priming, cache headers, logging, failure handling, rollback and pricing assumptions. |
| [Submission draft](submission.md) and [demo script](demo.md) | Judge-facing write-up, recording sequence, narration and evidence for the local film. |

### What a visitor sees

| Original · first visit during an outage | Improved · same injected failure |
|---|---|
| ![Original local test; map initialized, feed unavailable, no earthquakes](evidence/baseline-outage.png) | ![Improved local test; cached catalog, explicit age warning and usable events](evidence/improved-outage.png) |

Both captures use an explicitly synthetic four-event fixture and a local test grid. The map renderer is real MapLibre. No browser request was forwarded to a live provider.

### Reproduce the verification

From the repository root, use Node 22+, PowerShell, and a Python virtual environment with PyYAML 6.0.3, boto3 and CloudFormation Linter 1.61.0. The 24 writer/infrastructure cases also passed locally using Python 3.13.16, the same major/minor as the proposed Lambda runtime. The release smoke test supplies its own local AWS command double.

```powershell
node --test tests/catalog.test.cjs
python -B tests/test_snapshot_writer.py -v
cfn-lint -r us-east-1 -t infra/template.yaml
./tests/test_site_release.ps1
```

For the paired browser run, install the locked dependencies in `tests/browser` and use the browser command in its README. For the separate opt-in check with the public USGS service, run `python tests/check_public_feeds.py` from the root. That check prints UTC timestamps and per-window counts. It stores objects in memory and needs no AWS credentials. [Browser reproduction guide](../../tests/browser/README.md)

### Verification and remaining decisions

- **Review completed.** All 261 best practices in the live inventory were evaluated once across 57 categories. The raw confidential report is held separately from this public-source package.
- **Local implementation and checks completed.** The interface exposes live, cached and unavailable states. The writer's validation and conditional writes are tested against in-memory storage. The original bucket, OAC and distribution retain their logical IDs. The additional IAM grants target specific snapshot objects, log group and function.
- **Costs are estimates.** The scheduler, logging and writer charges depend on runtime and usage. Snapshot delivery varies with outage traffic and visitor regions.
- **Deployment requires approval.** The production account, effective IAM, change set, first three real S3 writes, edge age behavior and production rollback have not been exercised for this branch. The existing public URL was checked separately with a header-only request.
- **Challenge timing.** The original review, implementation and first experiments took place November 21, 2026. The post-implementation review and repeat experiments took place December 1 in India. The challenge terms required the review, implementation and submission between November 25 and November 30 at 1:00 p.m. Pacific. The event header listed 11:59 p.m. Pacific on November 30. [Official Rules](https://builder.aws.com/build/hackathons/7a94862a-95ea-37c2-9644-710d158a1316/let-the-agent-review-you?tab=rules)
- **Public project materials.** The GitHub package includes the reviewed code and the 2:42 film. For a contest entry, the terms require a public video on YouTube, Vimeo, Facebook Video or Youku. [Improved source](https://github.com/GunnerJyo/quakelens/tree/dd893bc024fa37d91305beaa8df244a519217365) · [Download the narrated MP4](https://raw.githubusercontent.com/GunnerJyo/quakelens/dea1f0e6b3fc3cb4fd6da096f885c418f6f0f589/docs/challenge/QuakeLens-demo.mp4)

### Judging criteria

| Criterion | Strength supported by evidence | Limitation and one final improvement |
|---|---|---|
| Technical innovation | A private, prepositioned snapshot can serve a cold browser. Source-generation freshness and conditional writes prevent misleading reuse and older overwrites. | Cloud-managed behavior is still inferred from configuration. Validate one authorized nonproduction refresh and conditional update. |
| Craft and execution | One harness drives both revisions with the same renderer, clock and fault. It exercises interactive points, clustering, magnitude filters, details and recovery. | AWS control-plane behavior was outside the harness. Rehearse the documented release and rollback in the intended environment. |
| Usefulness and impact | A visitor retains the ability to explore events in all three injected cold outages. The warning says when the catalog was generated. Expired data is removed. | This measures a single upstream failure with a healthy basemap. Measure real catalog-load success by state if the project proceeds to production. |
| Creativity and storytelling | The film follows a visitor from an empty map to a labeled cached view and back to live data, with the exact review finding and experimental denominator on screen. | Local map fixtures limit visual realism. A permitted staging capture with a genuine basemap could complement the controlled comparison. |
