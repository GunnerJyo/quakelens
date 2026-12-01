# QuakeLens Resilience demo

**Runtime 2 minutes 42 seconds.** The film follows a first-time visitor through a feed outage, the AWS review recommendation, the fallback implementation and recovery. The English voiceover is synthesized locally. Captions are burned into the video, and the MP4 also carries a selectable English subtitle track.

The review and local experiment took place on November 21, 2026, before the stated challenge window. The browser footage uses four synthetic events and a local map grid. The AWS architecture panel depicts the checked-in template. Production rollout and cloud validation are pending.

## Shot list and on-screen text

| Time | On-screen title | Screen action |
|---|---|---|
| 0:00–0:13 | When the map loads empty | Open the pinned baseline with a healthy local feed. Frame the event count, day selector and map points. |
| 0:13–0:31 | A first visit during an outage | Play the isolated baseline outage recording. Click Refresh while the browser-local USGS route remains blocked, then hold the final frame. |
| 0:31–0:52 | Design for graceful degradation | Typeset the exact invocation and the sanitized finding from review-provenance.json. Identify the pinned baseline, toolkit version and review date. |
| 0:52–1:08 | Prepare a copy before it is needed | Trace the scheduled refresh from USGS through the writer and the existing S3 origin. Trace the live and fallback reads from the browser. |
| 1:08–1:25 | Keep the last good snapshot | Show exact lines of the CloudFormation-embedded writer that compare generation times and conditionally write the S3 object. |
| 1:25–1:41 | Tell the visitor what they are seeing | Show the paired cached-outage screenshot. Magnify the persistent warning and thirty-minute source age. |
| 1:41–2:00 | Explore, then recover | Play the improved recording in chronological order. Select a threshold and a cached point, restore the local upstream route, and click Refresh. |
| 2:00–2:12 | When both sources fail | Hold the improved stale-snapshot capture. Enlarge its unavailable message and the empty event list. |
| 2:12–2:29 | Usable catalogs on a first visit | Show the cold-outage and healthy numerators and denominators from the measured results, followed by the complete trial count. |
| 2:29–2:42 | A map visitors can interpret | End on recovered-live evidence beside the public baseline project address, evidence file location and local-only scope. |

## Voiceover

**0:00–0:13**  QuakeLens lets you explore recent earthquakes by time, magnitude, and depth. What happens if the map opens, but the earthquake feed is down?

**0:13–0:31**  Start with a fresh browser and keep the map available. Block only the request for the earthquake catalog. The original site renders its controls. The catalog reports a failed fetch, and there are no events to select.

**0:31–0:52**  The official AWS Agent Toolkit reviewed the original repository in full. Its reliability finding was about graceful degradation. On a failed first request, the event list starts empty. Refresh calls the same upstream feed. The recommendation was to keep a validated snapshot available for that time window.

**0:52–1:08**  A cache filled by the visitor cannot help on their first visit. The new infrastructure template schedules a Lambda function every fifteen minutes. It stores a snapshot for each of the three feeds in private S3.

**1:08–1:25**  The writer checks the catalog before it stores anything. A malformed response leaves the previous snapshot available. It compares the source timestamp and writes conditionally, so a slower refresh cannot replace a newer catalog.

**1:25–1:41**  The browser still asks the live source first. If that fails, it tries the matching snapshot through CloudFront. Here the cached catalog is thirty minutes old. The warning says that newer events may be missing.

**1:41–2:00**  Even with the feed blocked, the magnitude filter works, and selecting a test event opens its details. Restore the live feed and click Refresh. The status changes to live, and the selected magnitude filter stays in place.

**2:00–2:12**  When the feed fails and the snapshot is older than an hour, QuakeLens clears the catalog and explains why it is unavailable.

**2:12–2:29**  In three cold starts during an injected outage, the baseline produced zero usable catalogs. The revised app produced three. Both versions passed all three healthy trials. The complete experiment includes thirty browser trials, with every result recorded for inspection.

**2:29–2:42**  Visitors can explore recent data during a brief interruption and see exactly how old it is. These results come from a local experiment. The AWS deployment still needs validation.

## Recording cues

- For the original build, open a fresh context at baseline commit `530d8a444a57dff7921502f2ad38db0de67ce4df`. Make the map style and renderer available locally, and abort the USGS route. Show the empty event list. Click **Refresh** with the same fault active. The recorded click occurs 4.67 seconds into the clip.
- For the candidate, start with the same refusal and an available, validated 30-minute-old snapshot. Show **CACHED**, the source timestamp, its age and the event count. Set the magnitude threshold to 5.5. The filtered catalog appears 5.79 seconds into the clip. Open the remaining event at 7.09 seconds. Restore the live test route, then click **Refresh**. At 11.34 seconds the app shows **LIVE**, magnitude 5.9, and the threshold still set to 5.5.
- In a separate fresh context, set the snapshot age to 61 minutes while keeping the live route down. Show the terminal unavailable state, the cleared list and the enabled Refresh control.
- Retain the on-screen local-test labels. The demonstrated browser actions are original Chromium compositor captures. An editorial hold extends each final frame for narration. The architecture, review and measurement panels transcribe source material and are labeled separately from the browser.
- To reproduce the measured trials, use the repository's pinned browser harness. The two motion clips illustrate the same states in a separate recording pass. The numerical evidence comes from the paired experiment. [Browser harness and reproduction commands](../../tests/browser/README.md)

## Evidence checklist

- [x] Cite the original revision, installed official skill, version, invocation and selected finding. The private review stays outside the public package. [Sanitized review provenance](review-provenance.json)
- [x] Illustrate the read fallback and the conditional snapshot write from the implementation. [Reader](../../site/catalog.js) · [CloudFormation source](../../infra/template.yaml)
- [x] Retain the matched browser controls, per-trial outcomes and cold-start denominators. [Paired machine-readable results](evidence/results.json) · [Measurement summary](evidence/summary.md)
- [x] Show a genuine failed original load, cached warning, interactive catalog, stale refusal and recovered live state. [Browser captures](evidence/)
- [x] Publish the improved revision and the 2:42 MP4 on GitHub.
- [x] Check the official Rules tab. The November 21 review and implementation predate the required period. GitHub hosts this recording as project evidence. The terms require a contest video to be public on YouTube, Vimeo, Facebook Video or Youku. [Official Rules](https://builder.aws.com/build/hackathons/7a94862a-95ea-37c2-9644-710d158a1316/let-the-agent-review-you?tab=rules)

**Public original project.** [GunnerJyo/quakelens](https://github.com/GunnerJyo/quakelens)

**Public improved code.** [Reviewed implementation](https://github.com/GunnerJyo/quakelens/tree/dd893bc024fa37d91305beaa8df244a519217365)

**Public demo video.** [Narrated MP4](https://raw.githubusercontent.com/GunnerJyo/quakelens/dea1f0e6b3fc3cb4fd6da096f885c418f6f0f589/docs/challenge/QuakeLens-demo.mp4)
