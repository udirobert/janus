"""Build validation evidence for the initial San Francisco market adapter slice."""
import argparse
import csv
import gzip
import hashlib
import json
import sys
import time
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path

from markets.san_francisco import (
    CONTRACT_HASH_FIELDS,
    MARKET,
    PAYMENT_HASH_FIELDS,
    PAYMENT_PATHS,
    PATH_CONTRACT_UNMATCHED,
    PATH_DIRECT_PAYMENT,
    PATH_REGISTER_MATCHED,
    PATH_UNCONTRACTED_PO,
    canon_contract,
    payment_path,
)

RAW_DIR = Path("data/raw/san-francisco")
OUT_DIR = Path("docs/data/markets/san-francisco")
MONEY_SCALE = Decimal("10000")
MONEY_QUANTUM = Decimal("0.0001")


def money_units(raw):
    value = Decimal((raw or "0").strip() or "0")
    scaled = value * MONEY_SCALE
    if scaled != scaled.to_integral_value():
        raise ValueError(f"amount exceeds ten-thousandth-dollar precision: {raw!r}")
    return int(scaled)


def source_money_units(raw):
    scaled = Decimal(str(raw or "0")) * MONEY_SCALE
    if scaled != scaled.to_integral_value():
        raise ValueError(f"independent source aggregate exceeds ten-thousandth-dollar precision: {raw!r}")
    return int(scaled)


def money(units):
    return float((Decimal(units) / MONEY_SCALE).quantize(MONEY_QUANTUM).normalize())


def sha256_file(path):
    digest = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def iter_gzip_csv(path):
    with gzip.open(path, "rt", encoding="utf-8", newline="") as fh:
        yield from csv.DictReader(fh)


def query_url(dataset, query):
    return f"{MARKET['sourceHost']}/resource/{dataset}.json?" + urllib.parse.urlencode({"$query": query})


def fetch_json_with_retries(url, timeout):
    for attempt in range(3):
        try:
            with urllib.request.urlopen(url, timeout=timeout) as response:
                return json.load(response)
        except Exception as exc:
            if attempt == 2:
                raise
            print(f"  source read retry {attempt + 1}: {exc}", flush=True)
            time.sleep(2 * (attempt + 1))


def fetch_query(dataset, query, timeout=180):
    url = query_url(dataset, query)
    return fetch_json_with_retries(url, timeout), url


def fetch_view(dataset):
    url = f"{MARKET['sourceHost']}/api/views/{dataset}.json"
    return fetch_json_with_retries(url, 60), url


def row_hash(row, fields):
    values = [row.get(field, "") for field in fields]
    encoded = json.dumps(values, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def multiset_digest(path, fields):
    hashes = []
    rows = 0
    for row in iter_gzip_csv(path):
        hashes.append(row_hash(row, fields))
        rows += 1
    distinct = len(set(hashes))
    combined = hashlib.sha256("".join(sorted(hashes)).encode("ascii")).hexdigest()
    return {
        "rows": rows,
        "distinctCanonicalRows": distinct,
        "duplicateRowInstances": rows - distinct,
        "canonicalRowMultisetSha256": combined,
    }


def source_snapshot_evidence(fiscal_year):
    payments = MARKET["datasets"]["payments"]
    contracts = MARKET["datasets"]["contracts"]
    payment_query = (
        "select count(*) as rows,sum(vouchers_paid) as dollars "
        f"where fiscal_year='{fiscal_year}'"
    )
    payment_rows, payment_url = fetch_query(payments, payment_query)
    contract_query = "select count(*) as rows,count(contract_no) as keyed,count(distinct contract_no) as distinct_keys"
    contract_rows, contract_url = fetch_query(contracts, contract_query)
    timestamp_query = (
        "select count(*) as rows,min(:created_at) as min_created,max(:created_at) as max_created,"
        "min(:updated_at) as min_updated,max(:updated_at) as max_updated"
    )
    timestamp_rows, timestamp_url = fetch_query(payments, timestamp_query)
    payment_view, payment_view_url = fetch_view(payments)
    contract_view, contract_view_url = fetch_view(contracts)
    return {
        "paymentsAggregate": {"rows": payment_rows[0], "query": payment_url},
        "contractsAggregate": {"rows": contract_rows[0], "query": contract_url},
        "paymentSystemTimestamps": {"rows": timestamp_rows[0], "query": timestamp_url},
        "paymentView": {"rowsUpdatedAt": payment_view.get("rowsUpdatedAt"), "query": payment_view_url},
        "contractView": {"rowsUpdatedAt": contract_view.get("rowsUpdatedAt"), "query": contract_view_url},
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--fiscal-year", required=True)
    parser.add_argument("--snapshot-dir")
    args = parser.parse_args()
    fiscal_year = args.fiscal_year
    if args.snapshot_dir:
        snapshot_dir = Path(args.snapshot_dir)
    else:
        latest_path = RAW_DIR / "latest.json"
        if not latest_path.exists():
            raise SystemExit(f"missing {latest_path}; run pipeline/pull_san_francisco.py --fiscal-year {fiscal_year}")
        snapshot_dir = Path(json.loads(latest_path.read_text(encoding="utf-8"))["snapshotDir"])
    payments_path = snapshot_dir / f"payments-fy{fiscal_year}.csv.gz"
    contracts_path = snapshot_dir / "contracts.csv.gz"
    for path in (payments_path, contracts_path):
        if not path.exists():
            raise SystemExit(f"missing {path}; run pipeline/pull_san_francisco.py --fiscal-year {fiscal_year}")

    print("hashing snapshots...", flush=True)
    payment_hashes = multiset_digest(payments_path, PAYMENT_HASH_FIELDS)
    contract_hashes = multiset_digest(contracts_path, CONTRACT_HASH_FIELDS)

    register_keys = set()
    register_key_rows = Counter()
    contract_rows = 0
    missing_contract_key_rows = 0
    for row in iter_gzip_csv(contracts_path):
        contract_rows += 1
        key = canon_contract(row.get("contract_no"))
        if not key:
            missing_contract_key_rows += 1
            continue
        register_keys.add(key)
        register_key_rows[key] += 1

    paths = {key: {"rows": 0, "units": 0} for key in PAYMENT_PATHS}
    direct_vendors = defaultdict(lambda: {"rows": 0, "units": 0})
    direct_departments = defaultdict(lambda: {"rows": 0, "units": 0})
    unmatched = defaultdict(lambda: {"rows": 0, "units": 0})
    totals = {"rows": 0, "units": 0, "keyed_rows": 0, "keyed_units": 0}

    print("joining validation slice...", flush=True)
    for row in iter_gzip_csv(payments_path):
        amount = money_units(row.get("vouchers_paid"))
        path, contract_key = payment_path(row, register_keys)
        totals["rows"] += 1
        totals["units"] += amount
        paths[path]["rows"] += 1
        paths[path]["units"] += amount
        if contract_key:
            totals["keyed_rows"] += 1
            totals["keyed_units"] += amount
        if path == PATH_CONTRACT_UNMATCHED:
            unmatched[contract_key]["rows"] += 1
            unmatched[contract_key]["units"] += amount
        elif path == PATH_DIRECT_PAYMENT:
            vendor = row.get("vendor") or "(blank vendor)"
            department = row.get("department") or "(blank department)"
            direct_vendors[vendor]["rows"] += 1
            direct_vendors[vendor]["units"] += amount
            direct_departments[department]["rows"] += 1
            direct_departments[department]["units"] += amount

    print("reading independent source aggregates...", flush=True)
    source = source_snapshot_evidence(fiscal_year)
    source_payment = source["paymentsAggregate"]["rows"]
    source_contract = source["contractsAggregate"]["rows"]
    source_rows = int(source_payment["rows"])
    source_payment_units = source_money_units(source_payment.get("dollars", "0"))
    source_contract_rows = int(source_contract["rows"])
    source_keyed_rows = int(source_contract["keyed"])
    source_distinct_keys = int(source_contract["distinct_keys"])

    path_rows_sum = sum(item["rows"] for item in paths.values())
    path_units_sum = sum(item["units"] for item in paths.values())
    keyed_path_rows = paths[PATH_REGISTER_MATCHED]["rows"] + paths[PATH_CONTRACT_UNMATCHED]["rows"]
    keyed_path_units = paths[PATH_REGISTER_MATCHED]["units"] + paths[PATH_CONTRACT_UNMATCHED]["units"]
    invariants = [
        {
            "name": "payment row count matches independent source aggregate",
            "actual": totals["rows"],
            "expected": source_rows,
            "ok": totals["rows"] == source_rows,
        },
        {
            "name": "payment dollar total matches independent source aggregate",
            "actual": money(totals["units"]),
            "expected": money(source_payment_units),
            "ok": totals["units"] == source_payment_units,
        },
        {
            "name": "payment-path rows partition the slice",
            "actual": path_rows_sum,
            "expected": totals["rows"],
            "ok": path_rows_sum == totals["rows"],
        },
        {
            "name": "payment-path dollars partition the slice",
            "actual": money(path_units_sum),
            "expected": money(totals["units"]),
            "ok": path_units_sum == totals["units"],
        },
        {
            "name": "matched plus unmatched contract-key rows equal keyed rows",
            "actual": keyed_path_rows,
            "expected": totals["keyed_rows"],
            "ok": keyed_path_rows == totals["keyed_rows"],
        },
        {
            "name": "matched plus unmatched contract-key dollars equal keyed dollars",
            "actual": money(keyed_path_units),
            "expected": money(totals["keyed_units"]),
            "ok": keyed_path_units == totals["keyed_units"],
        },
        {
            "name": "contract row count matches independent source aggregate",
            "actual": contract_rows,
            "expected": source_contract_rows,
            "ok": contract_rows == source_contract_rows,
        },
        {
            "name": "contract register key cardinality matches independent source aggregate",
            "actual": len(register_keys),
            "expected": source_distinct_keys,
            "ok": len(register_keys) == source_distinct_keys and contract_rows - missing_contract_key_rows == source_keyed_rows,
        },
        {
            "name": "canonical payment hash covers every slice row",
            "actual": payment_hashes["rows"],
            "expected": totals["rows"],
            "ok": payment_hashes["rows"] == totals["rows"],
        },
    ]

    unmatched_top = sorted(unmatched.items(), key=lambda item: -item[1]["units"])[:20]
    direct_vendor_top = sorted(direct_vendors.items(), key=lambda item: -item[1]["units"])[:20]
    direct_department_top = sorted(direct_departments.items(), key=lambda item: -item[1]["units"])[:20]
    timestamp = source["paymentSystemTimestamps"]["rows"]
    system_timestamps_replace_rows = (
        timestamp.get("min_created") == timestamp.get("max_created")
        and timestamp.get("min_updated") == timestamp.get("max_updated")
    )

    artifact = {
        "artifactType": "janus-market-validation",
        "artifactVersion": 1,
        "generatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "market": MARKET,
        "moneyUnits": {
            "scale": int(MONEY_SCALE),
            "quantum": "0.0001",
            "representation": "exact integer units in pipeline arithmetic; JSON dollar numbers are decimal renderings",
        },
        "scope": {
            "paymentsFiscalYears": [fiscal_year],
            "coverage": "initial validation slice, not full history",
            "coverageNote": "Supplier Contracts begin with FY2018-era PeopleSoft data; Vendor Payments extend back to FY2007. This slice validates adapter mechanics before any full-history backfill.",
        },
        "sourceEvidence": {
            "datasets": {
                "contracts": {
                    "id": MARKET["datasets"]["contracts"],
                    "landingUrl": f"{MARKET['sourceHost']}/City-Management-and-Ethics/Supplier-Contracts/{MARKET['datasets']['contracts']}",
                    "aggregateQuery": source["contractsAggregate"]["query"],
                    "metadataQuery": source["contractView"]["query"],
                    "rowsUpdatedAt": source["contractView"]["rowsUpdatedAt"],
                },
                "payments": {
                    "id": MARKET["datasets"]["payments"],
                    "landingUrl": f"{MARKET['sourceHost']}/City-Management-and-Ethics/Vendor-Payments-Vouchers-/{MARKET['datasets']['payments']}",
                    "aggregateQuery": source["paymentsAggregate"]["query"],
                    "metadataQuery": source["paymentView"]["query"],
                    "rowsUpdatedAt": source["paymentView"]["rowsUpdatedAt"],
                },
            },
            "paymentSystemTimestampQuery": source["paymentSystemTimestamps"]["query"],
            "paymentSystemTimestamps": timestamp,
            "publicationModeEvidence": {
                "mode": "snapshot-diff",
                "systemTimestampsReplaceRows": system_timestamps_replace_rows,
                "interpretation": "DataSF republishes the payment extract as a full replacement: the minimum and maximum Socrata row created/updated timestamps are identical across the dataset. Socrata row IDs and row system timestamps are therefore publication provenance, not stable row identity or row-level change signals.",
            },
        },
        "snapshots": {
            "payments": {
                "path": str(payments_path),
                "sha256Compressed": sha256_file(payments_path),
                "hashFields": list(PAYMENT_HASH_FIELDS),
                **payment_hashes,
            },
            "contracts": {
                "path": str(contracts_path),
                "sha256Compressed": sha256_file(contracts_path),
                "hashFields": list(CONTRACT_HASH_FIELDS),
                **contract_hashes,
            },
        },
        "totals": {
            "paymentRows": totals["rows"],
            "paymentDollars": money(totals["units"]),
            "paymentRowsWithContractKey": totals["keyed_rows"],
            "paymentDollarsWithContractKey": money(totals["keyed_units"]),
            "paths": {
                key: {"rows": paths[key]["rows"], "dollars": money(paths[key]["units"])}
                for key in PAYMENT_PATHS
            },
        },
        "joinEvidence": {
            "contractRows": contract_rows,
            "contractRowsWithKey": contract_rows - missing_contract_key_rows,
            "contractRowsWithoutKey": missing_contract_key_rows,
            "distinctRegisterKeys": len(register_keys),
            "registerRowsPerKeyMax": max(register_key_rows.values()) if register_key_rows else 0,
            "matchedRows": paths[PATH_REGISTER_MATCHED]["rows"],
            "matchedDollars": money(paths[PATH_REGISTER_MATCHED]["units"]),
            "unmatchedRows": paths[PATH_CONTRACT_UNMATCHED]["rows"],
            "unmatchedDollars": money(paths[PATH_CONTRACT_UNMATCHED]["units"]),
            "matchRates": {
                "rows": round(paths[PATH_REGISTER_MATCHED]["rows"] / totals["keyed_rows"], 6) if totals["keyed_rows"] else None,
                "dollars": round(paths[PATH_REGISTER_MATCHED]["units"] / totals["keyed_units"], 6) if totals["keyed_units"] else None,
            },
            "topUnmatchedContractKeys": [
                {"contractNumber": key, "rows": item["rows"], "dollars": money(item["units"])}
                for key, item in unmatched_top
            ],
        },
        "directPaymentEvidence": {
            "topVendors": [
                {"vendor": key, "rows": item["rows"], "dollars": money(item["units"])}
                for key, item in direct_vendor_top
            ],
            "topDepartments": [
                {"department": key, "rows": item["rows"], "dollars": money(item["units"])}
                for key, item in direct_department_top
            ],
        },
        "invariants": invariants,
        "caveats": [
            "Payment rows are voucher accounting distribution lines, not one row per check or one row per voucher.",
            "Direct Payments are a source-system payment path, not evidence of impropriety; debt service, benefits, intergovernmental payments, refunds and other mandatory payments can legitimately use it.",
            "Supplier Contracts are project-team constituent rows, not one row per contract; contract keys must be collapsed deliberately.",
            "Some direct-payment rows use aggregate payees such as Single Payment Payees, so vendor-level interpretation is narrower than Chicago's.",
            "This artifact validates the adapter boundary and join evidence. It is not yet a full explorer build or a live watcher integration.",
        ],
    }

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    out_path = OUT_DIR / "validation.json"
    out_path.write_text(json.dumps(artifact, indent=2) + "\n")
    print(f"wrote {out_path}", flush=True)
    failed = [item["name"] for item in invariants if not item["ok"]]
    if failed:
        print("FAILED invariants: " + "; ".join(failed), flush=True)
        return 1
    print("VALIDATION OK", flush=True)
    print(json.dumps(artifact["totals"], indent=2), flush=True)
    print(json.dumps(artifact["joinEvidence"]["matchRates"], indent=2), flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
