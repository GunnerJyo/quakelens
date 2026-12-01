# QuakeLens kept the map. The review helped it keep the catalog.

**Latest review · December 1, 2026.** I reran the official AWS Agent Toolkit review on the implemented branch and repeated the local outage experiment. The original revision loaded a usable catalog in 0 of 3 trials. The improved revision loaded one in 3 of 3, with a median of 551 ms. [December 1 review](review-2026-12-01.json) · [Per-trial measurements](evidence/browser-2026-12-01.json)

QuakeLens is a public earthquake explorer. S3 and CloudFront deliver the site, Amazon Location supplies its basemap, and MapLibre renders USGS events in the browser. That split made a failure easy to miss. The homepage could answer HTTP 200 and the map could open, while a first-time visitor had no earthquakes to explore.

On November 21, 2026, I asked, “Use the Well-Architected Review skill of Agent Toolkit to review this project.” The review ran in full mode against the original public commit. The installed AWS skill and its eight supporting files matched their pinned upstream revision. Its finding **REL05-BP01** identified a hard dependency on USGS. On an initial failure, Refresh sent another request to the same source, and the S3 origin held no catalog. I chose this finding because a visitor could experience it and a browser test could reproduce it. [Sanitized review record](review-provenance.json) · [AWS guidance](https://docs.aws.amazon.com/wellarchitected/latest/framework/rel05-bp01.html)

### What changed

The visitor still gets live USGS data first. A scheduled Lambda independently validates each of the three feed windows and writes a last-known-good snapshot to the existing private S3 origin. On a feed failure, even a new browser can read the appropriate snapshot through CloudFront. The interface shows **CACHED**, the USGS generation time and a warning. After one hour the snapshot expires. A refresh can restore **LIVE** in the same session.

The writer bounds downloads and retries. It checks the feed timestamp, counts, IDs and coordinates before publishing. Conditional writes protect newer data when two runs overlap. A failed monthly refresh can leave the good monthly snapshot intact while the other windows update. [Implementation and operations](operations.md)

### The same failure, twice

The browser test ran the original Git revision and the changed app with the same MapLibre release, synthetic USGS-shaped events, local basemap and fixed clock. It aborted the USGS request inside the browser. Each trial started in a new context. The baseline loaded a usable catalog in **0 of 3** outage trials. The improved build loaded one in **3 of 3**. In the improved build a visitor could filter cached events, open their details, and refresh back to live data when the source returned. With both sources unavailable, or a snapshot older than the policy, the UI reported **UNAVAILABLE**. Both builds passed the healthy control in **3 of 3** trials. [Recorded measurements and screenshots](evidence/summary.md) · [Reproduction instructions](../../tests/browser/README.md)

One separate check used real USGS responses. The exact writer source in CloudFormation produced day, week and month snapshots accepted by the browser validator. The storage was in memory. The paired outage experiment used synthetic fixtures throughout. [Public feed compatibility record](evidence/source-compatibility.json)

A visitor can explore a recent catalog during an upstream interruption, but the snapshot cannot include subsequent events. QuakeLens is an educational explorer. Official agencies provide earthquake warnings. The local measurements demonstrate behavior under the injected fault. This branch has not been deployed to the public URL. [Original public source](https://github.com/GunnerJyo/quakelens) · [Original public application](https://d2ksx722i7d9l2.cloudfront.net/)

**Improved source code.** [Reviewed implementation on GitHub](https://github.com/GunnerJyo/quakelens/tree/dd893bc024fa37d91305beaa8df244a519217365)

**Demonstration video.** [QuakeLens before and after, 2 minutes 42 seconds (MP4)](https://raw.githubusercontent.com/GunnerJyo/quakelens/dea1f0e6b3fc3cb4fd6da096f885c418f6f0f589/docs/challenge/QuakeLens-demo.mp4)

**Project timing.** The original review, implementation and first local experiments took place on November 21, 2026. The December 1 follow-up assessed the existing fix. The challenge terms required the review and implementation during the submission period beginning November 25. [Official Rules](https://builder.aws.com/build/hackathons/7a94862a-95ea-37c2-9644-710d158a1316/let-the-agent-review-you?tab=rules)
