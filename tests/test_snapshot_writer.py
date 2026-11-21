"""Offline tests execute the Python source CloudFormation packages as index.py."""
import copy
import hashlib
import io
import json
import sys
import types
import unittest
from contextlib import redirect_stdout
from email.message import Message
from pathlib import Path
from unittest.mock import Mock, patch
from urllib.error import HTTPError, URLError

import yaml
from botocore.exceptions import ClientError

ROOT = Path(__file__).resolve().parents[1]


class TemplateLoader(yaml.SafeLoader):
    pass


TemplateLoader.add_multi_constructor(
    "!", lambda loader, tag, node: {tag: loader.construct_scalar(node)}
)
template = yaml.load((ROOT / "infra/template.yaml").read_text(encoding="utf-8"), Loader=TemplateLoader)
resources = template["Resources"]
writer = types.ModuleType("snapshot_test_target")
source = resources["SnapshotWriter"]["Properties"]["Code"]["ZipFile"]
exec(compile(source, "index.py", "exec"), writer.__dict__)

# All features, identifiers and timestamps in this file are deterministic test data.
NOW = 1_700_000_000_000
FEED = "all_week"
KEY = "snapshots/all_week.geojson"


def catalog(generated=NOW, feed=FEED):
    return {
        "type": "FeatureCollection",
        "metadata": {"generated": generated, "count": 1, "url": writer.BASE + feed + ".geojson"},
        "features": [{
            "type": "Feature", "id": "synthetic-test-only",
            "geometry": {"type": "Point", "coordinates": [-100, 45, -1.5]},
            "properties": {"time": generated - 1000, "mag": -0.7, "url": None, "place": None},
        }],
    }


def aws_error(status, operation):
    return ClientError({"Error": {"Code": str(status)}, "ResponseMetadata": {"HTTPStatusCode": status}}, operation)


class Response(io.BytesIO):
    def __init__(self, body, *, url=None, mime="application/geo+json", size=None, status=200):
        super().__init__(body)
        self.status = status
        self.url = url or writer.BASE + FEED + ".geojson"
        self.headers = Message()
        self.headers["Content-Type"] = mime
        if size is not None:
            self.headers["Content-Length"] = str(size)

    def geturl(self):
        return self.url


class ConditionalStore:
    def __init__(self):
        self.objects = {}
        self.puts = 0
        self.before_put = None
        self.missing_status = 403

    def head_object(self, Bucket, Key):
        if Key not in self.objects:
            raise aws_error(self.missing_status, "HeadObject")
        obj = self.objects[Key]
        return {"ETag": obj["ETag"], "Metadata": obj["Metadata"]}

    def put_object(self, **params):
        key = params["Key"]
        if self.before_put:
            callback, self.before_put = self.before_put, None
            callback()
        prior = self.objects.get(key)
        create = params.get("IfNoneMatch") == "*"
        update = prior and params.get("IfMatch") == prior["ETag"]
        if not (create and not prior or not create and update):
            raise aws_error(412, "PutObject")
        params["ETag"] = '"' + hashlib.sha256(params["Body"]).hexdigest() + '"'
        self.objects[key] = params
        self.puts += 1


class ValidationTests(unittest.TestCase):
    def test_valid_catalog_and_legitimate_empty(self):
        data = catalog()
        self.assertEqual(writer.validate(data, FEED, NOW), NOW)
        data["metadata"]["count"], data["features"] = 0, []
        self.assertEqual(writer.validate(data, FEED, NOW), NOW)

    def test_nullable_optional_fields_and_magnitude(self):
        data = catalog()
        del data["metadata"]["url"]
        props = data["features"][0]["properties"]
        del props["url"], props["place"]
        props["mag"] = None
        self.assertEqual(writer.validate(data, FEED, NOW), NOW)

    def test_malformed_collections_and_other_feed_rejected(self):
        for field, value in (("type", "Feature"), ("metadata", None), ("features", {}), ("features", [])):
            with self.subTest(field=field, value=value):
                data = catalog()
                data[field] = value
                with self.assertRaises(writer.FeedError):
                    writer.validate(data, FEED, NOW)
        for key, value in (("count", True), ("count", None), ("count", 0), ("url", writer.BASE + "all_day.geojson")):
            data = catalog()
            data["metadata"][key] = value
            with self.subTest(key=key, value=value), self.assertRaises(writer.FeedError):
                writer.validate(data, FEED, NOW)

    def test_source_freshness_boundaries(self):
        for delta in (-writer.MAX_AGE, 0, writer.SKEW):
            self.assertEqual(writer.validate(catalog(NOW + delta), FEED, NOW), NOW + delta)
        for delta in (-writer.MAX_AGE - 1, writer.SKEW + 1):
            with self.assertRaises(writer.FeedError):
                writer.validate(catalog(NOW + delta), FEED, NOW)

    def test_unique_ids_and_event_shapes(self):
        data = catalog()
        data["features"].append(copy.deepcopy(data["features"][0]))
        data["metadata"]["count"] = 2
        with self.assertRaises(writer.FeedError):
            writer.validate(data, FEED, NOW)
        for key, value in (("type", "Point"), ("id", " "), ("id", 5), ("geometry", None), ("properties", [])):
            data = catalog()
            data["features"][0][key] = value
            with self.subTest(key=key), self.assertRaises(writer.FeedError):
                writer.validate(data, FEED, NOW)

    def test_coordinate_magnitude_and_time_checks(self):
        for coords in ([1, 2], [181, 2, 3], [1, -91, 3], [1, 2, None], [True, 3, 4], [1, 4, float("nan")], [1, 3, 10**500]):
            data = catalog()
            data["features"][0]["geometry"]["coordinates"] = coords
            with self.subTest(coords=coords), self.assertRaises(writer.FeedError):
                writer.validate(data, FEED, NOW)
        for key, value in (("mag", False), ("mag", "2.3"), ("mag", float("inf")), ("time", 0),
                           ("time", NOW + writer.SKEW + 1), ("place", {"label": "invalid"})):
            data = catalog()
            data["features"][0]["properties"][key] = value
            with self.subTest(key=key, value=value), self.assertRaises(writer.FeedError):
                writer.validate(data, FEED, NOW)

    def test_event_link_origin_policy(self):
        self.assertTrue(writer.usgs_link("https://earthquake.usgs.gov/earthquakes/eventpage/test"))
        for url in ("http://earthquake.usgs.gov/test", "https://earthquake.usgs.gov.example/test",
                    "https://user@earthquake.usgs.gov/test", "https://earthquake.usgs.gov:8443/test", 15):
            data = catalog()
            data["features"][0]["properties"]["url"] = url
            with self.subTest(url=url), self.assertRaises(writer.FeedError):
                writer.validate(data, FEED, NOW)


class FetchTests(unittest.TestCase):
    def test_status_type_and_stream_limits(self):
        responses = (
            Response(b"{}", status=204), Response(b"{}", mime="text/html"),
            Response(b"{}", url="https://example.invalid/catalog"), Response(b"{}", size=99),
            Response(b"123456789"), Response(b"123", size=2),
        )
        for response in responses:
            with self.subTest(response=response), patch.object(writer, "MAX_BYTES", 8), self.assertRaises(writer.FeedError):
                writer.fetch(FEED, Mock(open=Mock(return_value=response)))

    def test_happy_response_is_parsed_and_redirects_disabled(self):
        response = Response(json.dumps(catalog()).encode())
        op = Mock(open=Mock(return_value=response))
        self.assertEqual(writer.fetch(FEED, op), catalog())
        sent = op.open.call_args
        self.assertEqual(sent.args[0].full_url, writer.BASE + FEED + ".geojson")
        self.assertGreater(sent.kwargs["timeout"], 0)
        self.assertIsNone(writer.RejectRedirect().redirect_request(None, None, 302, "", {}, "https://example.invalid/"))

    def test_deadline_and_nonstandard_json_rejected(self):
        with patch.object(writer.time, "monotonic", side_effect=(0, 11)):
            with self.assertRaises(writer.TemporaryFeedError):
                writer.fetch(FEED, Mock(open=Mock(return_value=Response(b"{}"))))
        for payload in (b"NaN", b"Infinity", b"not json"):
            with self.subTest(payload=payload), self.assertRaises(ValueError):
                writer.fetch(FEED, Mock(open=Mock(return_value=Response(payload))))

    def test_retry_http_status_classification(self):
        for status, transient in ((404, False), (302, False), (429, True), (503, True)):
            failure = HTTPError("https://example.invalid", status, "", {}, io.BytesIO())
            with self.subTest(status=status), self.assertRaises(writer.FeedError) as raised:
                writer.fetch(FEED, Mock(open=Mock(side_effect=failure)))
            self.assertEqual(isinstance(raised.exception, writer.TemporaryFeedError), transient)
        with self.assertRaises(writer.TemporaryFeedError):
            writer.fetch(FEED, Mock(open=Mock(side_effect=URLError("offline"))))


class PublicationTests(unittest.TestCase):
    def setUp(self):
        self.store = ConditionalStore()

    def publish(self, data):
        with patch.object(writer, "fetch", return_value=data), patch.object(writer, "milliseconds", return_value=NOW):
            return writer.refresh(FEED, None, self.store, "unit-bucket")["outcome"]

    def test_first_publish_for_both_missing_key_statuses(self):
        for status in (403, 404):
            with self.subTest(status=status):
                self.store = ConditionalStore()
                self.store.missing_status = status
                self.assertEqual(self.publish(catalog()), "published")
                record = self.store.objects[KEY]
                self.assertEqual(record["IfNoneMatch"], "*")
                stored = json.loads(record["Body"])
                self.assertEqual(stored["features"], catalog()["features"])
                self.assertEqual(stored["quakelens"], {"schemaVersion": 1, "retrievedAt": NOW, "feed": FEED})
                self.assertEqual(record["Metadata"]["source-generated-ms"], str(NOW))

    def test_equal_and_older_candidates_cannot_replace_good_content(self):
        self.publish(catalog())
        previous = self.store.objects[KEY]
        for generated in (NOW, NOW - 1000):
            self.assertEqual(self.publish(catalog(generated)), "unchanged")
            self.assertIs(self.store.objects[KEY], previous)
        self.assertEqual(self.store.puts, 1)

    def test_newer_candidate_uses_current_etag(self):
        self.publish(catalog(NOW - 1000))
        etag = self.store.objects[KEY]["ETag"]
        self.assertEqual(self.publish(catalog()), "published")
        self.assertEqual(self.store.objects[KEY]["IfMatch"], etag)

    def test_concurrent_first_write_preserves_newer_winner(self):
        self.store.before_put = lambda: self.publish(catalog())
        self.assertEqual(self.publish(catalog(NOW - 1)), "unchanged")
        self.assertEqual(self.store.puts, 1)

    def test_concurrent_update_preserves_newer_winner(self):
        self.publish(catalog(NOW - 5000))
        self.store.before_put = lambda: self.publish(catalog())
        self.assertEqual(self.publish(catalog(NOW - 3000)), "unchanged")
        self.assertEqual(self.store.objects[KEY]["Metadata"]["source-generated-ms"], str(NOW))

    def test_forbidden_head_does_not_authorize_overwrite(self):
        self.publish(catalog(NOW - 1))
        prior = self.store.objects[KEY]
        with patch.object(self.store, "head_object", side_effect=aws_error(403, "HeadObject")) as head:
            with self.assertRaises(ClientError):
                self.publish(catalog())
        self.assertIs(self.store.objects[KEY], prior)
        self.assertEqual(head.call_count, 2)

    def test_invalid_or_unfresh_source_and_unknown_storage_metadata_preserve_object(self):
        self.publish(catalog(NOW - 1))
        prior = self.store.objects[KEY]
        for bad in ({}, catalog(NOW - writer.MAX_AGE - 1), catalog(NOW + writer.SKEW + 1)):
            with self.subTest(bad=bad), self.assertRaises(writer.FeedError):
                self.publish(bad)
            self.assertIs(self.store.objects[KEY], prior)
        del prior["Metadata"]["source-generated-ms"]
        with self.assertRaises(writer.FeedError):
            self.publish(catalog())
        self.assertIs(self.store.objects[KEY], prior)

    def test_bounded_transient_retry_and_permanent_rejection(self):
        for failure, expected in ((writer.TemporaryFeedError("timeout"), 2), (writer.FeedError("invalid"), 1)):
            with patch.object(writer, "fetch", side_effect=failure) as fetch, patch.object(writer.time, "sleep") as sleep:
                with self.assertRaises(writer.FeedError):
                    writer.refresh(FEED, None, self.store, "unit-bucket")
                self.assertEqual(fetch.call_count, expected)
                self.assertEqual(sleep.call_count, expected - 1)
        self.assertFalse(self.store.objects)

    def test_handler_preserves_sibling_feeds_and_sanitizes_logs(self):
        def payload(feed, opener):
            if feed == "all_week":
                raise ValueError("this mock text should stay private")
            return catalog(feed=feed)
        with patch.dict(writer.os.environ, {"SNAPSHOT_BUCKET": "unit-bucket"}), patch.object(writer.boto3, "client", return_value=self.store), patch.object(writer, "milliseconds", return_value=NOW), patch.object(writer, "fetch", side_effect=payload):
            output = io.StringIO()
            with redirect_stdout(output), self.assertRaises(RuntimeError):
                writer.handler({}, None)
        lines = [json.loads(line) for line in output.getvalue().splitlines()]
        self.assertEqual([r["outcome"] for r in lines], ["published", "failed", "published"])
        self.assertNotIn("this mock text", output.getvalue())
        self.assertEqual(set(self.store.objects), {"snapshots/all_day.geojson", "snapshots/all_month.geojson"})


class InfrastructureTests(unittest.TestCase):
    def test_private_origin_and_preserved_snapshot_keys(self):
        bucket = resources["SiteBucket"]["Properties"]
        self.assertTrue(all(bucket["PublicAccessBlockConfiguration"].values()))
        self.assertEqual(bucket["BucketEncryption"]["ServerSideEncryptionConfiguration"][0]["ServerSideEncryptionByDefault"]["SSEAlgorithm"], "AES256")
        self.assertEqual(resources["SiteOriginAccessControl"]["Properties"]["OriginAccessControlConfig"]["SigningBehavior"], "always")
        statements = resources["SiteBucketPolicy"]["Properties"]["PolicyDocument"]["Statement"]
        self.assertEqual(len(statements), 2)
        read, protect = statements
        self.assertEqual(read["Principal"], {"Service": "cloudfront.amazonaws.com"})
        self.assertEqual(read["Action"], "s3:GetObject")
        self.assertIn("SiteDistribution", read["Condition"]["StringEquals"]["AWS:SourceArn"]["Sub"])
        self.assertEqual((protect["Effect"], protect["Principal"]), ("Deny", "*"))
        self.assertEqual(set(protect["Action"]), {"s3:DeleteObject", "s3:DeleteObjectVersion"})
        self.assertEqual(protect["Resource"]["Sub"], "${SiteBucket.Arn}/snapshots/*")

    def test_writer_permissions_only_three_keys_and_log_group(self):
        role = resources["SnapshotWriterRole"]["Properties"]
        storage, logs = role["Policies"][0]["PolicyDocument"]["Statement"]
        self.assertEqual(set(storage["Action"]), {"s3:GetObject", "s3:PutObject"})
        self.assertEqual({r["Sub"] for r in storage["Resource"]}, {"${SiteBucket.Arn}/snapshots/" + f + ".geojson" for f in writer.FEEDS})
        self.assertEqual(set(logs["Action"]), {"logs:PutLogEvents", "logs:CreateLogStream"})
        self.assertEqual(logs["Resource"], {"GetAtt": "SnapshotLogGroup.Arn"})

    def test_single_bounded_schedule_and_role_trust(self):
        self.assertEqual(sum(r["Type"] == "AWS::Scheduler::Schedule" for r in resources.values()), 1)
        schedule = resources["SnapshotSchedule"]["Properties"]
        self.assertEqual(schedule["ScheduleExpression"], "rate(15 minutes)")
        self.assertEqual(schedule["State"], {"Ref": "SnapshotScheduleState"})
        self.assertEqual(schedule["FlexibleTimeWindow"]["Mode"], "OFF")
        self.assertEqual(schedule["Target"]["RetryPolicy"], {"MaximumEventAgeInSeconds": 600, "MaximumRetryAttempts": 1})
        role = resources["SnapshotSchedulerRole"]["Properties"]
        trust = role["AssumeRolePolicyDocument"]["Statement"][0]
        self.assertEqual(trust["Principal"], {"Service": "scheduler.amazonaws.com"})
        self.assertEqual(trust["Condition"]["StringEquals"], {"aws:SourceArn": {"GetAtt": "SnapshotScheduleGroup.Arn"}, "aws:SourceAccount": {"Ref": "AWS::AccountId"}})
        statement, = role["Policies"][0]["PolicyDocument"]["Statement"]
        self.assertEqual((statement["Action"], statement["Resource"]), ("lambda:InvokeFunction", {"GetAtt": "SnapshotWriter.Arn"}))
        self.assertEqual(resources["SnapshotInvokeConfig"]["Properties"]["MaximumRetryAttempts"], 0)
        self.assertEqual(resources["SnapshotLogGroup"]["Properties"]["RetentionInDays"], 14)

    def test_managed_resources_and_runtime_cost_envelope(self):
        self.assertEqual(len(resources), 11)
        self.assertEqual(resources["SnapshotWriter"]["Properties"]["MemorySize"], 512)
        self.assertEqual(resources["SnapshotWriter"]["Properties"]["Timeout"], 120)
        self.assertEqual(resources["SnapshotWriter"]["Properties"]["Architectures"], ["x86_64"])
        origin = resources["SiteDistribution"]["Properties"]["DistributionConfig"]["Origins"][0]
        self.assertEqual(origin["OriginAccessControlId"], {"GetAtt": "SiteOriginAccessControl.Id"})
        self.assertEqual(str(template["AWSTemplateFormatVersion"]), "2010-09-09")


if __name__ == "__main__":
    if sys.argv[1:] == ["--check-usgs"]:
        opener = writer.request.build_opener(writer.RejectRedirect())
        for feed in writer.FEEDS:
            data = writer.fetch(feed, opener)
            observed = writer.milliseconds()
            generated = writer.validate(data, feed, observed)
            print(json.dumps({"feed": feed, "count": len(data["features"]), "generated": generated, "observed": observed}))
    else:
        unittest.main()
