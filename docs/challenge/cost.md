# Incremental AWS cost

**Planning estimate for US East (N. Virginia), November 21, 2026.** At an assumed **10 billed seconds** per refresh, the scheduled writer would cost about **USD 0.29 per 30-day month**, before viewer delivery, taxes, and any retries. The same model at 30 billed seconds is about USD 0.77. These are list-price scenarios. No service was deployed or metered for this estimate.

The template configures one 512 MiB x86 Lambda, one 15-minute schedule, and one 14-day log group. There are 2,880 scheduled runs in 30 days. Budget for three HEADs and three changed-object PUTs per run. The three real snapshots totaled 8,329,162 bytes in the local source check. Round storage up to 0.01 GB-month for this example, assuming three current objects and no retained object versions. [Measured object sizes](evidence/source-compatibility.json)

| Item | Calculation before free allowances | USD per 30 days |
|---|---|---:|
| Lambda duration | 2,880 × 10 s × 0.5 GB × $0.0000166667 per GB-s | 0.24000 |
| Lambda requests | 2,880 × $0.20 per million | 0.00058 |
| Scheduler invocations | 2,880 × $1 per million | 0.00288 |
| S3 PUT and HEAD | 8,640 × $0.005/1,000 + 8,640 × $0.0004/1,000 | 0.04666 |
| S3 Standard storage | 0.01 GB-month × $0.023 | 0.00023 |
| CloudWatch Logs | Assumed 2 KiB/run including runtime logs, about 0.0055 GiB ingested at $0.50/GB, plus up to 14 days retained at $0.03/GB-month | ~0.00283 |

Rates were checked against AWS's published pricing and a documented US East S3 Standard example. Billing plans and discounts are account-specific. [Lambda](https://aws.amazon.com/lambda/pricing/) · [EventBridge Scheduler](https://aws.amazon.com/eventbridge/pricing/) · [S3 Standard request and storage rates](https://docs.aws.amazon.com/solutions/latest/automated-security-response-on-aws/cost.html) · [CloudWatch](https://aws.amazon.com/cloudwatch/pricing/)

**Delivery during an outage depends on traffic.** Estimate incremental CloudFront viewer charges as billable HTTPS requests × the plan's regional request rate, plus billable delivered GB × the regional transfer rate. Add S3 GETs on origin cache misses. As a scale reference, 1,000 deliveries of the observed monthly snapshot would carry about 6.83 GB before wire compression. The viewer's location, compression, distribution plan, cache hit rate and outage traffic were unmeasured. Live USGS traffic still goes directly from the browser to USGS. [CloudFront pricing](https://aws.amazon.com/cloudfront/pricing/) · [S3 pricing](https://aws.amazon.com/s3/pricing/)

The original CloudFront site and Location map already incur their own usage costs. Increased map usage during an outage can affect that bill. Account-level logging, bucket versioning, custom alarms, invalidations and repeated invocations can add charges. The template adds no NAT gateway, database, provisioned concurrency or dedicated compute fleet. On an authorized deployment, replace the assumed duration and log size with billed duration, invocation counts and log ingestion, then reconcile against Cost Explorer.
