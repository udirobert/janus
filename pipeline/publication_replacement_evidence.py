#!/usr/bin/env python3
"""Build compact replacement-candidate evidence for post-snapshot payment rows.

The live Socrata row system fields show when a row was republished; the frozen
CSV snapshot shows whether the same logical voucher row was already present
before that republication. Socrata does not expose a deletion log, so this
script never claims a proven pairing. It records exact, checkable counts and
marks only the narrow mechanical case: one matching voucher in the frozen
snapshot, one exact visible-field tuple there, and one matching voucher live.

Usage:
    python3 pipeline/publication_replacement_evidence.py row-id [row-id...] \
        > docs/data/publication-replacements.json
"""

import csv
import json
import sys
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SNAPSHOT = ROOT / "data" / "raw" / "payments.csv"
RESOURCE = "https://data.cityofchicago.org/resource/s4vu-giwb.json"
SELECT = ":id,:created_at,:updated_at,voucher_number,amount,check_date,department_name,contract_number,vendor_name"
FIELDS = {
    "voucherNumber": "voucher_number",
    "checkDate": "check_date",
    "department": "department_name",
    "contractNumber": "contract_number",
    "vendor": "vendor_name",
}


def source_rows(params):
    url = RESOURCE + "?" + urllib.parse.urlencode(params)
    with urllib.request.urlopen(url, timeout=30) as res:  # noqa: S310 - fixed public host
        body = json.load(res)
    if not isinstance(body, list):
        raise ValueError("unexpected Socrata response")
    return body


def money_text(value):
    try:
        return format(Decimal(str(value)).normalize(), "f")
    except (InvalidOperation, ValueError):
        return str(value)


def live_row(row_id):
    rows = source_rows({
        "$select": SELECT,
        "$where": ":id='" + row_id.replace("'", "''") + "'",
        "$limit": "1",
    })
    if len(rows) != 1:
        raise ValueError(f"{row_id}: expected one live row, got {len(rows)}")
    row = rows[0]
    out = {"rowId": row[":id"], "createdAt": row[":created_at"], "updatedAt": row[":updated_at"]}
    for to, source in FIELDS.items():
        if row.get(source):
            out[to] = row[source]
    if row.get("amount") not in (None, ""):
        out["amount"] = float(Decimal(row["amount"]))
    return out


def voucher_count(voucher):
    rows = source_rows({
        "$select": "count(*) as rows",
        "$where": "voucher_number='" + voucher.replace("'", "''") + "'",
    })
    return int(rows[0]["rows"])


def main():
    row_ids = sys.argv[1:]
    if not row_ids:
        print(__doc__.strip(), file=sys.stderr)
        return 2

    live = {row_id: live_row(row_id) for row_id in row_ids}
    vouchers = {row.get("voucherNumber", "") for row in live.values()}
    if "" in vouchers:
        raise ValueError("replacement evidence requires a voucher number")

    counts = {voucher: {"voucherRows": 0, "exactTupleRows": 0, "snapshotLine": None} for voucher in vouchers}
    live_by_voucher = {row["voucherNumber"]: row for row in live.values()}
    if len(live_by_voucher) != len(live):
        raise ValueError("pass distinct voucher rows; this artifact is keyed by voucher evidence")

    with SNAPSHOT.open(newline="", encoding="utf-8") as fh:
        for line_no, row in enumerate(csv.DictReader(fh), start=2):
            voucher = row["voucher_number"]
            if voucher not in counts:
                continue
            state = counts[voucher]
            state["voucherRows"] += 1
            candidate = live_by_voucher[voucher]
            exact = (
                money_text(row["amount"]) == money_text(candidate.get("amount", ""))
                and row["check_date"] == candidate.get("checkDate", "")
                and row["department_name"] == candidate.get("department", "")
                and row["contract_number"] == candidate.get("contractNumber", "")
                and row["vendor_name"] == candidate.get("vendor", "")
            )
            if exact:
                state["exactTupleRows"] += 1
                if state["snapshotLine"] is None:
                    state["snapshotLine"] = line_no

    rows = {}
    for row_id in sorted(live):
        row = live[row_id]
        voucher = row["voucherNumber"]
        state = counts[voucher]
        live_count = voucher_count(voucher)
        candidate = (
            state["voucherRows"] == 1
            and state["exactTupleRows"] == 1
            and live_count == 1
        )
        rows[row_id] = {
            **row,
            "snapshotVoucherRows": state["voucherRows"],
            "snapshotExactTupleRows": state["exactTupleRows"],
            "snapshotLine": state["snapshotLine"],
            "liveVoucherRows": live_count,
            "replacementCandidate": candidate,
        }

    artifact = {
        "generatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z"),
        "method": "Compare the live row's voucher, amount, check date, department, contract and vendor with the frozen payments.csv snapshot. A candidate requires exactly one matching voucher row and exactly one exact visible-field tuple in the snapshot, plus exactly one matching voucher row live at generation time. Socrata exposes no deletion log, so this is a replacement candidate, not a proven pairing.",
        "rows": rows,
    }
    json.dump(artifact, sys.stdout, indent=2, sort_keys=True)
    sys.stdout.write("\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
