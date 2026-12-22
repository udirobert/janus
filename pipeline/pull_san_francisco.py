"""Pull the initial San Francisco validation slice into deterministic compressed CSV snapshots."""
import argparse
import csv
import gzip
import hashlib
import io
import json
import re
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

from markets.san_francisco import CONTRACT_FIELDS, MARKET, PAYMENT_FIELDS

PAGE = 50000
RAW_DIR = Path("data/raw/san-francisco")
MAX_UNAPPROVED_ROWS = 400_000


def url_for(dataset, params, suffix="json"):
    return f"{MARKET['sourceHost']}/resource/{dataset}.{suffix}?{urllib.parse.urlencode(params)}"


def fetch_json(url, timeout=120):
    with urllib.request.urlopen(url, timeout=timeout) as response:
        return json.load(response)


def source_count(dataset, where=None):
    params = {"$select": "count(*) as rows"}
    if where:
        params["$where"] = where
    rows = fetch_json(url_for(dataset, params))
    return int(rows[0]["rows"]), url_for(dataset, params)


def source_rows_updated_at(dataset):
    url = f"{MARKET['sourceHost']}/api/views/{dataset}.json"
    view = fetch_json(url)
    return int(view["rowsUpdatedAt"]), url


def deterministic_gzip_text(path):
    raw = open(path, "wb")
    gz = gzip.GzipFile(filename="", mode="wb", fileobj=raw, mtime=0)
    return io.TextIOWrapper(gz, encoding="utf-8", newline="")


def sha256_file(path):
    digest = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def read_csv_page(dataset, fields, offset, where=None):
    params = {
        "$select": ",".join(fields),
        "$limit": PAGE,
        "$offset": offset,
        "$order": ":id",
    }
    if where:
        params["$where"] = where
    url = url_for(dataset, params, suffix="csv")
    for attempt in range(4):
        try:
            with urllib.request.urlopen(url, timeout=180) as response:
                return response.read().decode("utf-8"), url
        except Exception as exc:
            print(f"  retry {attempt + 1} at offset {offset}: {exc}", flush=True)
            time.sleep(2 * (attempt + 1))
    raise SystemExit(f"failed pulling {dataset} at offset {offset}")


def pull_dataset(name, dataset, fields, out_path, where=None, allow_large=False):
    expected_before, count_url = source_count(dataset, where)
    rows_updated_before, view_url = source_rows_updated_at(dataset)
    if expected_before > MAX_UNAPPROVED_ROWS and not allow_large:
        raise SystemExit(
            f"{name} slice has {expected_before} rows; pass --allow-large for slices above {MAX_UNAPPROVED_ROWS}"
        )
    rows_written = 0
    offset = 0
    header = None
    first_url = None
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with deterministic_gzip_text(out_path) as fh:
        writer = None
        while True:
            text, url = read_csv_page(dataset, fields, offset, where)
            if first_url is None:
                first_url = url
            reader = csv.reader(io.StringIO(text))
            batch = list(reader)
            if not batch:
                break
            if header is None:
                header = batch[0]
                writer = csv.writer(fh, lineterminator="\n")
                writer.writerow(header)
                data_rows = batch[1:]
            else:
                data_rows = batch[1:] if batch[0] == header else batch
            if not data_rows:
                break
            writer.writerows(data_rows)
            rows_written += len(data_rows)
            print(f"  {name}: {rows_written} rows (offset {offset})", flush=True)
            if len(data_rows) < PAGE:
                break
            offset += PAGE
    expected_after, _ = source_count(dataset, where)
    rows_updated_after, _ = source_rows_updated_at(dataset)
    if rows_written != expected_before or expected_after != expected_before or rows_updated_after != rows_updated_before:
        raise SystemExit(
            f"{name} pull inconsistent: wrote {rows_written}, count before {expected_before}, after {expected_after}, "
            f"rowsUpdatedAt before {rows_updated_before}, after {rows_updated_after}"
        )
    digest = sha256_file(out_path)
    print(f"DONE {name}: {rows_written} rows -> {out_path} sha256={digest}", flush=True)
    return {
        "dataset": dataset,
        "path": str(out_path),
        "rows": rows_written,
        "sha256Compressed": digest,
        "countQuery": count_url,
        "metadataQuery": view_url,
        "rowsUpdatedAt": rows_updated_before,
        "firstPageQuery": first_url,
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--fiscal-year", required=True, help="four-digit fiscal year for the payment validation slice")
    parser.add_argument("--skip-payments", action="store_true")
    parser.add_argument("--skip-contracts", action="store_true")
    parser.add_argument("--allow-large", action="store_true")
    args = parser.parse_args()
    if not re.fullmatch(r"\d{4}", args.fiscal_year):
        raise SystemExit("--fiscal-year must be a four-digit year")

    RAW_DIR.mkdir(parents=True, exist_ok=True)
    retrieved_at = datetime.now(timezone.utc)
    retrieval_id = retrieved_at.strftime("%Y%m%dT%H%M%SZ")
    snapshot_dir = RAW_DIR / retrieval_id
    snapshot_dir.mkdir(parents=True, exist_ok=True)
    manifest = {
        "retrievedAt": retrieved_at.isoformat(timespec="seconds"),
        "retrievalId": retrieval_id,
        "snapshotDir": str(snapshot_dir),
        "market": MARKET,
        "fiscalYear": args.fiscal_year,
        "snapshots": {},
    }
    if not args.skip_contracts:
        manifest["snapshots"]["contracts"] = pull_dataset(
            "contracts",
            MARKET["datasets"]["contracts"],
            CONTRACT_FIELDS,
            snapshot_dir / "contracts.csv.gz",
            allow_large=args.allow_large,
        )
    if not args.skip_payments:
        where = f"fiscal_year='{args.fiscal_year}'"
        manifest["snapshots"]["payments"] = pull_dataset(
            f"payments FY{args.fiscal_year}",
            MARKET["datasets"]["payments"],
            PAYMENT_FIELDS,
            snapshot_dir / f"payments-fy{args.fiscal_year}.csv.gz",
            where=where,
            allow_large=args.allow_large,
        )
    manifest_path = snapshot_dir / "manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n")
    latest_path = RAW_DIR / "latest.json"
    latest_path.write_text(json.dumps({
        "retrievedAt": manifest["retrievedAt"],
        "retrievalId": retrieval_id,
        "snapshotDir": str(snapshot_dir),
    }, indent=2) + "\n")
    print(f"wrote {manifest_path} and updated {latest_path}", flush=True)


if __name__ == "__main__":
    sys.exit(main())
