"""Opt-in compatibility check. Reads the three public USGS feeds and uses in-memory storage."""
import json
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

from test_snapshot_writer import ConditionalStore, ROOT, writer


def main():
    store = ConditionalStore()
    opener = writer.request.build_opener(writer.RejectRedirect())
    checks = []
    for feed in writer.FEEDS:
        result = writer.refresh(feed, opener, store, "in-memory")
        body = store.objects["snapshots/" + feed + ".geojson"]["Body"]
        browser_check = """
const fs = require('node:fs');
const catalog = require('./site/catalog.js');
const data = JSON.parse(fs.readFileSync(0, 'utf8'));
const result = catalog.validate(data, process.argv[1], 'CACHED');
process.stdout.write(String(result.features.length));
"""
        browser_count = int(subprocess.run(
            ["node", "-e", browser_check, feed], cwd=ROOT, input=body,
            stdout=subprocess.PIPE, check=True).stdout)
        if browser_count != result["count"]:
            raise ValueError("Browser and writer counts differ")
        checks.append({"window": feed, "sourceGeneratedMs": result["sourceGenerated"],
                       "count": browser_count, "snapshotBytes": len(body)})
    record = {"completedUtc": datetime.now(timezone.utc).isoformat(), "windows": checks,
              "scope": "Real USGS via the CloudFormation writer source. In-memory conditional object store. Browser validator executed in Node. No AWS account calls."}
    text = json.dumps(record, indent=2) + "\n"
    if len(sys.argv) == 2:
        Path(sys.argv[1]).write_text(text, encoding="utf-8")
    else:
        print(text, end="")


if __name__ == "__main__":
    main()
