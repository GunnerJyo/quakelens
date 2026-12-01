# QuakeLens — Earth, in motion

Explore recent earthquakes around the world through an interactive map. QuakeLens combines the **USGS Earthquake GeoJSON feeds** with **MapLibre GL JS** and **Amazon Location Service** to make seismic activity easier to explore.

<p align="center">
  <strong>Original public deployment:</strong> <a href="https://d2ksx722i7d9l2.cloudfront.net/">QuakeLens on CloudFront</a>
</p>

QuakeLens was built for the **AWS Builder Center Weekend Challenge: Map it** (October 30 – November 2, 2026).

The resilience branch adds a first-visit fallback for USGS outages. Under the same injected failure, the original revision loaded a usable catalog in 0/3 fresh browser sessions and this branch loaded one in 3/3. The fixtures and basemap were local. The public deployment has not been updated with this branch. [Review provenance](docs/challenge/review-provenance.json) · [Browser evidence](docs/challenge/evidence/summary.md) · [Deployment and rollback](docs/challenge/operations.md)

**Latest Well-Architected review · December 1, 2026.** The official AWS Agent Toolkit reviewed the implemented branch. The new local outage comparison reproduced the recovery in all three fresh sessions, with a median of 551 ms. [December 1 review and measurements](docs/challenge/review-2026-12-01.json)

## What you can explore

- **Global earthquake map** with clustered markers at lower zoom levels.
- **Three time windows:** past 24 hours, 7 days, and 30 days.
- **Minimum-magnitude filter** to focus on events from a selected magnitude threshold.
- **Magnitude-aware markers:** marker size represents earthquake magnitude.
- **Depth visualization:** marker colours distinguish shallow, intermediate, and deep events.
- **Event details:** select a marker or recent-event entry to inspect its magnitude, place, time, depth, and USGS event page.
- **Summary statistics:** number of events shown, events of magnitude 4.5 and above, and the largest event in the selected results.
- **Manual refresh** to request the latest feed again.

The earthquake catalog is live data, so event counts and the largest event change as USGS updates its feeds.

## Data source

QuakeLens uses the United States Geological Survey (USGS) public Earthquake GeoJSON feeds:

| In-app time window | USGS feed |
|---|---|
| Past 24 hours | [`all_day.geojson`](https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_day.geojson) |
| Past 7 days | [`all_week.geojson`](https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_week.geojson) |
| Past 30 days | [`all_month.geojson`](https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_month.geojson) |

Each GeoJSON feature represents an earthquake event. QuakeLens reads the event's point coordinates and properties such as magnitude, place, event time, and event-detail URL. The depth value is taken from the third coordinate in the GeoJSON point geometry.

The browser prefers the selected USGS feed. If the live request times out, fails validation, or contains an old response, it tries a validated snapshot for that same window through CloudFront. A scheduled Lambda prepares the snapshots independently of visitors. A first-time visitor can therefore use the fallback with empty browser storage.

| Source shown | What the visitor is viewing |
|---|---|
| LIVE | A valid USGS catalog generated within the last 15 minutes. |
| CACHED | A previously validated USGS catalog generated within the last 60 minutes. The warning and UTC timestamp remain visible while exploring. |
| UNAVAILABLE | Neither source can provide an acceptable catalog. Refresh retries both paths. |

The clock policy allows five minutes of skew. The browser checks age again while a tab remains open. Generation time describes the catalog, while individual earthquake times describe events. QuakeLens is an educational explorer. For public earthquake warnings, use the responsible official agency.

Source documentation: [USGS Earthquake GeoJSON Feeds](https://earthquake.usgs.gov/earthquakes/feed/v1.0/geojson.php).

## How the map works

[MapLibre GL JS](https://maplibre.org/maplibre-gl-js/docs/) renders the interactive map in the browser. QuakeLens converts the returned USGS GeoJSON features into a map source, then displays individual earthquake points and clusters. The map uses marker size to communicate magnitude and colour to communicate depth band. Selecting an event opens a detail popup and links to the corresponding USGS event page.

**Amazon Location Service** provides the map style and basemap tiles. The application uses a restricted Amazon Location API key for browser map access. If the key is unavailable, the source code has an OpenStreetMap raster-style fallback; the deployed application is configured to use Amazon Location Service.

## AWS architecture

QuakeLens is a static, browser-based application. It does not require an application server or a database.

```text
                         ┌──────────────────────────────┐
                         │        Visitor's browser     │
                         │  HTML · CSS · JavaScript     │
                         │       MapLibre GL JS         │
                         └──────────────┬───────────────┘
                                        │
                    ┌───────────────────┼──────────────────┐
                    │                   │                  │
             Static site files     Earthquake data     Basemap style
                    │                   │                  │
                    ▼                   ▼                  ▼
             Amazon CloudFront       USGS GeoJSON      Amazon Location
                    │                                     Service
                    ▼
              Private Amazon S3  ◄── validated snapshots ── Lambda ◄── Scheduler
               site + snapshots                               │
                                                             ▼
                                                        USGS GeoJSON
```

| Service / technology | Role in QuakeLens |
|---|---|
| **Amazon S3** | Stores the static website and one validated snapshot per feed window in the private bucket. |
| **Amazon CloudFront** | Delivers the website over HTTPS. CloudFront accesses the private S3 origin using Origin Access Control (OAC). |
| **Amazon Location Service** | Provides the map style and basemap used by the interactive map. |
| **AWS CloudFormation** | Defines the hosting infrastructure in `infra/template.yaml`. |
| **AWS Lambda and Amazon EventBridge Scheduler** | Refresh the three fallback objects every 15 minutes. |
| **USGS GeoJSON** | Supplies the live earthquake dataset directly to the browser. |
| **MapLibre GL JS** | Renders the interactive map and earthquake data in the browser. |

### Request flow

1. A visitor opens the CloudFront URL.
2. CloudFront retrieves the static site assets from the private S3 bucket.
3. The browser requests the selected earthquake feed from USGS.
4. If the live response fails validation or retrieval, the browser requests the selected window's snapshot from the distribution and checks its provenance and age. MapLibre GL JS displays the accepted earthquake features over the basemap.
5. The visitor can filter the displayed events, zoom into clusters, and open event details.

The same-origin snapshot paths are `/snapshots/all_day.geojson`, `/snapshots/all_week.geojson` and `/snapshots/all_month.geojson`. Scope the site sync so publishing or rolling back assets preserves those objects.

## Repository structure

```text
quakelens/
├── docs/challenge/            # Provenance, before/after evidence and release instructions
├── infra/
│   └── template.yaml          # Hosting, snapshot writer and schedule
├── site/
│   ├── index.html             # Application page
│   ├── app.js                 # USGS data, filters, statistics and map logic
│   ├── catalog.js             # Data validation, timeouts and live/snapshot selection
│   └── styles.css             # Application styling
├── Deploy-QuakeLens.ps1       # Uploads site, generates runtime config and invalidates CloudFront
├── tests/                     # Browser comparison, writer, infrastructure and release checks
├── .gitignore                 # Excludes generated configuration and key files
└── README.md
```

`site/config.js` is generated by the deployment script and is intentionally **not committed**. The `quakelens-create-key.json` and `quakelens-update-key.json` files used when managing the Amazon Location key are also excluded from the public repository.

## Deployment

The site deployment script expects the stack and restricted Amazon Location key to exist. For this branch, review the CloudFormation change set, deploy and verify the snapshot writer, check all three objects, and then publish assets. [Deployment sequence, permissions and rollback](docs/challenge/operations.md)

### Prerequisites

- An AWS account with the required services available in `us-east-1`.
- AWS CLI installed and configured with credentials for the target account.
- Windows PowerShell.
- The CloudFormation stack named `quakelens`, created from `infra/template.yaml`, with outputs named `SiteBucketName` and `DistributionId`.
- An Amazon Location API key named `QuakeLensMapKey` in `us-east-1`, permitted to access the intended map resource and restricted to the deployed site's HTTP referrer.

Check that the AWS CLI is using the intended account:

```powershell
aws sts get-caller-identity
```

### Deploy the website

From the repository root, run:

```powershell
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
.\Deploy-QuakeLens.ps1
```

The process-level execution-policy change applies only to the current PowerShell session. The deployment script:

1. Reads the S3 bucket and CloudFront distribution IDs from the `quakelens` CloudFormation stack.
2. Retrieves the existing `QuakeLensMapKey` value without printing it.
3. Generates `site/config.js` locally for the browser application.
4. Syncs the `site` folder to the private S3 bucket.
5. Requests a CloudFront invalidation for the updated site.

After the invalidation completes, open the CloudFront URL printed by the script. The public website is already deployed at:

**[Open the original public QuakeLens deployment](https://d2ksx722i7d9l2.cloudfront.net/)**

## Security notes

- **Never commit AWS IAM access keys, secret keys, session tokens, or other AWS credentials.**
- Do not commit `site/config.js` or the key-management JSON files. They are excluded through `.gitignore`.
- The Amazon Location key used by a browser application is visible to visitors as part of normal browser requests. It is a public application key, **not** an AWS IAM credential. Restrict it to the required map actions, intended map resource, and your website's referrer; review usage and billing regularly.
- Do not rely on a referrer restriction as a substitute for limiting key permissions and monitoring usage.
- The S3 bucket is private; CloudFront is the public delivery endpoint.

## Technology stack

- HTML5
- CSS3
- JavaScript (no build step or package manager required)
- [MapLibre GL JS](https://maplibre.org/maplibre-gl-js/docs/)
- [USGS Earthquake GeoJSON](https://earthquake.usgs.gov/earthquakes/feed/v1.0/geojson.php)
- Amazon Location Service
- Amazon S3, Amazon CloudFront, and AWS CloudFormation

## Original October challenge

For the AWS Builder Center Weekend Challenge: Map it entry, include:

- The USGS dataset and the information it contains.
- How MapLibre GL JS displays the GeoJSON data and how Amazon Location Service provides the basemap.
- The AWS services used and each service's role.
- The live application URL: [QuakeLens](https://d2ksx722i7d9l2.cloudfront.net/).
- A public demo video shorter than three minutes in the Builder Center submission's **demo** field.

A public source repository is encouraged by the challenge. The demo video link is not included here because it should be added once the video has been published.

## Acknowledgements

- Earthquake data: [United States Geological Survey (USGS)](https://www.usgs.gov/programs/earthquake-hazards).
- Mapping library: [MapLibre GL JS](https://maplibre.org/maplibre-gl-js/docs/).
- Basemap: Amazon Location Service. The source also contains an OpenStreetMap fallback; OpenStreetMap data attribution is shown in the application when that fallback is used.
