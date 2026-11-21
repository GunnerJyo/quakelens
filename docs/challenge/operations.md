# Snapshot operations

QuakeLens reads USGS first. A scheduled writer prepares three independently updated catalogs for cold visits during an upstream outage. The fallback needs one successful refresh for the requested window before it can help a visitor. If both sources fail or the source data is older than one hour, the application reports unavailability. An ongoing feed outage can outlast that hour.

## Ingestion and freshness

A cached “Past 24 hours” view covers the USGS day feed as it stood at the displayed generation time. The same rule applies to week and month. The application keeps this source timestamp separate from the time the writer retrieved the data.

One EventBridge Scheduler invocation every 15 minutes calls a Python 3.13 Lambda function using x86_64, 512 MiB and a 120-second timeout. Each invocation processes the three USGS feeds separately. The fetcher uses only the fixed USGS HTTPS endpoints, rejects redirects and limits each response to 24 MiB. It sets a four-second socket timeout and a ten-second streaming deadline checked between reads. A socket read in progress can extend that deadline by its socket timeout. Transient network errors, HTTP 408, 429 and 5xx can trigger one retry after a 250-millisecond delay. Permanent errors and invalid catalogs skip publication.

The validator checks the collection, source generation time, feature count, unique identifiers, coordinates, event times, magnitude and supplied event-link origin. A catalog with zero features is valid when the source declares a count of zero. The writer accepts source data up to 15 minutes old with up to five minutes of forward clock skew. The saved GeoJSON keeps USGS metadata and events and adds `quakelens.schemaVersion`, `quakelens.feed` and `quakelens.retrievedAt`. All timestamps in the envelope are UTC epoch milliseconds. The browser applies its own validation and uses USGS `metadata.generated` for the one-hour fallback limit.

The writer reads the existing object's generation timestamp and ETag with HEAD. It writes a newer catalog only when the ETag still matches. A missing object can produce HTTP 403 without bucket-list permission, so both 403 and 404 take the create-only path. A conditional PUT using `If-None-Match: *` protects any existing object. A conditional conflict causes at most one recheck. Equal, older or invalid candidates leave the current object in place. Stored objects without valid generation metadata require operator inspection. [S3 conditional writes](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html) · [S3 HEAD permissions](https://docs.aws.amazon.com/AmazonS3/latest/API/API_HeadObject.html)

Snapshot keys are `snapshots/all_day.geojson`, `snapshots/all_week.geojson` and `snapshots/all_month.geojson`. Their content type is `application/json`. Object metadata asks shared caches to revalidate after 60 seconds and browsers to revalidate on use. CloudFront can impose its own minimum or maximum TTL, so inspect the actual distribution and object headers during rollout. The application's source-age check also applies to edge responses. [CloudFront cache duration](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/Expiration.html)

## Resource and permission changes

| Resource | Release behavior |
|---|---|
| Existing S3 bucket, origin access control and CloudFront distribution | Keep the existing logical IDs and properties. CloudFront continues to read objects with its distribution-scoped OAC. |
| Existing bucket policy | Add an explicit deny for `s3:DeleteObject` and `s3:DeleteObjectVersion` under `snapshots/*`. This protects catalogs if an older deployment script syncs the bucket root. It also applies to administrators until the bucket policy is explicitly changed. |
| Lambda and its role | Add one function and one role. Allow `s3:GetObject` and `s3:PutObject` on the three catalog keys, and `logs:CreateLogStream` and `logs:PutLogEvents` on the new log group. |
| CloudWatch Logs | Add one log group with 14-day retention. Each invocation writes a short result per feed. |
| Scheduler group, schedule and execution role | Add one of each. The role grants `lambda:InvokeFunction` on the writer. The trust policy requires the current AWS account and the exact schedule **group** ARN. |
| Lambda asynchronous invocation configuration | Add one resource. Scheduler gets one delivery retry within 600 seconds. Once Lambda accepts the event, handler errors get zero automatic function-error retries, and queued events expire after 600 seconds. The next scheduled run can refresh the catalog. |

The seven new resources require IAM capability acknowledgment. The Lambda source is the inline Python block in `infra/template.yaml`. CloudFormation packages it as `index.py`, and the unit tests execute that exact block. Scheduler calls Lambda asynchronously. Account-level load and throttling can still affect delivery. [Inline Lambda code](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-lambda-function-code.html) · [Scheduler trust](https://docs.aws.amazon.com/scheduler/latest/UserGuide/cross-service-confused-deputy-prevention.html) · [Asynchronous delivery](https://docs.aws.amazon.com/lambda/latest/dg/with-eventbridge-scheduler.html)

## Local checks

From the repository root, use a local Python virtual environment with Boto3, PyYAML and cfn-lint. The authoring checks used Python 3.12.14, Boto3 1.44.1, PyYAML 6.0.3 and cfn-lint 1.61.0. Cloud-hosted Python 3.13 and the runtime-supplied SDK require the deployment smoke test below.

```powershell
python -m pip install boto3==1.44.1 PyYAML==6.0.3 cfn-lint==1.61.0
python -B tests/test_snapshot_writer.py -v
cfn-lint -r us-east-1 -t infra/template.yaml
.\tests\test_site_release.ps1
```

The release test shadows the AWS executable with a local fake. It verifies the generated configuration location and the exact sync exclusion using a temporary site directory. Synthetic earthquake records exist only in tests. For an optional public-source smoke test, `python -B tests/test_snapshot_writer.py --check-usgs` downloads each official USGS feed once, validates it and prints counts and timestamps. This command does not write snapshots.

## Reviewed rollout

These instructions apply to an authorized update of the existing stack. First confirm the target account and region, review estimated incremental charges and preserve the currently deployed template, release assets, deployment parameters and public URL. Keep the old site in a separate checkout. Confirm that the deployed S3 bucket, OAC and distribution map to the logical IDs in this template. Account-specific outputs and generated browser configuration belong in private operator records.

Prepare a change set in the confirmed account. Set the appropriate profile and region in the operator's shell. Use a new change-set name for each attempt.

```powershell
$region = 'us-east-1'
$stack = 'quakelens'
$change = 'quakelens-snapshots-review-01'
aws sts get-caller-identity
aws cloudformation create-change-set --stack-name $stack --region $region --change-set-name $change --change-set-type UPDATE --template-body file://infra/template.yaml --capabilities CAPABILITY_IAM
aws cloudformation wait change-set-create-complete --stack-name $stack --region $region --change-set-name $change
aws cloudformation describe-change-set --stack-name $stack --region $region --change-set-name $change --query 'Changes[].ResourceChange.[Action,LogicalResourceId,Replacement]' --output table
```

Expect seven additions and one in-place change to `SiteBucketPolicy`. A removal, unexpected modification, or replacement of an existing resource needs investigation. Execute the reviewed change set only after deployment approval, then wait for `stack-update-complete`. The default enables the scheduler. You can pass the parameter `SnapshotScheduleState=DISABLED` in a change set for a controlled pause. [CloudFormation change sets](https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/using-cfn-updating-stacks-changesets.html)

1. Read the stack outputs for the function, log group, distribution and site URL. Wait for the first scheduled refresh, or invoke the writer once after approval to prime the three keys. For a manual Lambda invocation, check the returned `FunctionError` field as well as the execution logs.
2. Verify three valid outcomes in the log group. Fetch each snapshot through the existing HTTPS distribution. Check `quakelens.feed`, `schemaVersion`, `retrievedAt`, USGS `metadata.generated`, matching feature counts, and object cache headers. Check that the source timestamp is within 15 minutes for the first rollout. An authorization error, source error or unavailable key blocks this rollout.
3. Confirm the existing private bucket configuration, OAC and restricted map-key settings. Phased rollouts should leave the old site running until all three snapshots are available.
4. Run `.\Deploy-QuakeLens.ps1 -Region $region -Stack $stack`. The release script excludes `snapshots/*` from uploads and deletion. Wait for the returned CloudFront invalidation ID using `aws cloudfront wait invalidation-completed --distribution-id <distribution-id> --id <invalidation-id>`. Recheck the URL, all windows, source labels and filters. Test failures through local browser interception only. [AWS CLI sync exclusion behavior](https://docs.aws.amazon.com/cli/latest/reference/s3/sync.html)

## Monitoring and rollback

The log group's JSON records contain the feed, outcome and either the source generation time and event count or a short failure category. A partial failure leaves other successful publications intact and fails the invocation so the Lambda Errors metric records it. Inspect scheduled invocations, Lambda Errors, throttles and duration along with the timestamps of all three actual objects. Repeated failures or a snapshot older than 30 minutes warrant investigation before the one-hour cutoff. Compare USGS availability, validation failures, IAM errors and object metadata. Release operators must exercise this path after deployment. No alarm destinations are provisioned by this release.

To roll the UI back, use the **updated** deployment script with the previous known-good site's directory, for example `.\Deploy-QuakeLens.ps1 -Region $region -Stack $stack -SiteDirectory '<previous-checkout>/site'`. This regenerates config for the target account and preserves the snapshot exclusion. Wait for invalidation, verify the previous site and verify the snapshots. Keep the protective bucket policy active throughout this step. An older script would encounter access denied when attempting to delete protected objects and could stop before invalidation.

To stop ingestion, make a reviewed update setting `SnapshotScheduleState=DISABLED`. In-flight or already accepted invocations can finish. Investigate and re-enable the schedule after a valid snapshot has been published for every window. For a full infrastructure rollback, restore the former site first, archive necessary deployment evidence, then review a change set against the preserved prior stack template. Removing the seven new resources removes their log group and snapshot deletion protection. S3 objects survive in the existing bucket. Use the updated sync script for all subsequent site releases while those objects need retention. Keep the existing stack, bucket and distribution in service.

## Cost inputs

A 30-day month at four scheduled refreshes per hour produces 2,880 scheduled invocations before retries. With all three feeds healthy and newer on each run, the design performs 8,640 HEAD requests and 8,640 PUT requests. Unchanged feeds skip PUT. Conflicts and retries add requests. Storage is three latest objects in the baseline unversioned bucket. Versioning or lifecycle rules applied outside this template would change the estimate. Lambda compute is `2,880 × 0.5 GiB × average billed seconds`. The 120-second timeout sets the per-invocation ceiling. Include logging, snapshot GETs, edge delivery and applicable transfer using the actual traffic and regional prices. The local tests do not measure AWS billed duration.
