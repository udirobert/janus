#!/usr/bin/env python3
"""Zero-dependency verification of the published Janus data artifacts."""

import csv
import gzip
import json
import sys
import tempfile
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path

from markets.san_francisco import (
    CONTRACT_HASH_FIELDS,
    PAYMENT_HASH_FIELDS,
    PAYMENT_PATHS,
    PATH_REGISTER_MATCHED,
    PATH_CONTRACT_UNMATCHED,
    canon_contract,
    payment_path,
)
from validate_san_francisco import money, money_units, multiset_digest, sha256_file
from diff_san_francisco import compare as compare_sf_snapshots

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "docs" / "data"
SNAPSHOT_PAYMENTS = ROOT / "data" / "raw" / "payments.csv"
FILES = ["stats", "vendors", "departments", "uncontracted"]
CENT = Decimal("0.01")

results = []


def check(name, ok, detail):
    results.append(ok)
    print(f"{'PASS' if ok else 'FAIL'} {name}: {detail}")


def dec(x):
    return Decimal(str(x))


def load():
    data = {}
    errors = []
    for name in FILES:
        path = DATA_DIR / f"{name}.json"
        try:
            with open(path, encoding="utf-8") as fh:
                data[name] = json.load(fh)
        except Exception as exc:  # noqa: BLE001
            errors.append(f"{path.name}: {exc}")
    if errors:
        check("load", False, "; ".join(errors))
        return None
    check("load", True, ", ".join(f"{n}.json" for n in FILES))
    return data


def check_san_francisco_validation():
    artifact_path = DATA_DIR / "markets" / "san-francisco" / "validation.json"
    try:
        artifact = json.loads(artifact_path.read_text(encoding="utf-8"))
        payments_path = ROOT / artifact["snapshots"]["payments"]["path"]
        contracts_path = ROOT / artifact["snapshots"]["contracts"]["path"]
        failures = []

        for label, path, snapshot, fields in (
            ("payments", payments_path, artifact["snapshots"]["payments"], PAYMENT_HASH_FIELDS),
            ("contracts", contracts_path, artifact["snapshots"]["contracts"], CONTRACT_HASH_FIELDS),
        ):
            if sha256_file(path) != snapshot["sha256Compressed"]:
                failures.append(f"{label} compressed sha256 mismatch")
            digest = multiset_digest(path, fields)
            for key in ("rows", "distinctCanonicalRows", "duplicateRowInstances", "canonicalRowMultisetSha256"):
                if digest[key] != snapshot[key]:
                    failures.append(f"{label} {key} mismatch")

        register_keys = set()
        contract_rows = 0
        contract_rows_without_key = 0
        with gzip.open(contracts_path, "rt", encoding="utf-8", newline="") as fh:
            for row in csv.DictReader(fh):
                contract_rows += 1
                key = canon_contract(row.get("contract_no"))
                if key:
                    register_keys.add(key)
                else:
                    contract_rows_without_key += 1

        path_totals = {key: {"rows": 0, "units": 0} for key in PAYMENT_PATHS}
        payment_rows = 0
        payment_units = 0
        with gzip.open(payments_path, "rt", encoding="utf-8", newline="") as fh:
            for row in csv.DictReader(fh):
                amount = money_units(row.get("vouchers_paid"))
                path, _contract_key = payment_path(row, register_keys)
                payment_rows += 1
                payment_units += amount
                path_totals[path]["rows"] += 1
                path_totals[path]["units"] += amount

        totals = artifact["totals"]
        join = artifact["joinEvidence"]
        if payment_rows != totals["paymentRows"]:
            failures.append(f"payment rows {payment_rows} != {totals['paymentRows']}")
        if money(payment_units) != totals["paymentDollars"]:
            failures.append(f"payment dollars {money(payment_units)} != {totals['paymentDollars']}")
        for path in PAYMENT_PATHS:
            published = totals["paths"][path]
            actual = path_totals[path]
            if actual["rows"] != published["rows"] or money(actual["units"]) != published["dollars"]:
                failures.append(f"{path} partition mismatch")
        if path_totals[PATH_REGISTER_MATCHED]["rows"] != join["matchedRows"]:
            failures.append("matched row count mismatch")
        if money(path_totals[PATH_REGISTER_MATCHED]["units"]) != join["matchedDollars"]:
            failures.append("matched dollar total mismatch")
        if path_totals[PATH_CONTRACT_UNMATCHED]["rows"] != join["unmatchedRows"]:
            failures.append("unmatched row count mismatch")
        if money(path_totals[PATH_CONTRACT_UNMATCHED]["units"]) != join["unmatchedDollars"]:
            failures.append("unmatched dollar total mismatch")
        if contract_rows != join["contractRows"] or contract_rows_without_key != join["contractRowsWithoutKey"]:
            failures.append("contract row grain mismatch")
        if len(register_keys) != join["distinctRegisterKeys"]:
            failures.append("distinct register-key count mismatch")
        failed_invariants = [row["name"] for row in artifact.get("invariants", []) if not row.get("ok")]
        if failed_invariants:
            failures.append("published invariant failure: " + "; ".join(failed_invariants[:2]))

        check(
            "san francisco adapter validation",
            not failures,
            f"FY{artifact['scope']['paymentsFiscalYears'][0]} slice verified: {payment_rows} voucher distribution lines, "
            f"{contract_rows} contract rows, canonical snapshot digests and join partitions match"
            if not failures
            else "; ".join(failures[:4]),
        )
    except Exception as exc:  # noqa: BLE001
        check("san francisco adapter validation", False, f"{artifact_path}: {exc}")


def check_san_francisco_snapshot_diff():
    try:
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            before = tmp / "before.csv.gz"
            after = tmp / "after.csv.gz"
            common = {field: "same" for field in PAYMENT_HASH_FIELDS}
            common.update({"fiscal_year": "2027", "voucher": "v-common", "vouchers_paid": "10.00"})
            old = dict(common, voucher="v-changed", vouchers_paid="20.00")
            new = dict(common, voucher="v-changed", vouchers_paid="21.00")
            for path, rows in ((before, [common, old]), (after, [common, new])):
                with gzip.open(path, "wt", encoding="utf-8", newline="") as fh:
                    writer = csv.DictWriter(fh, fieldnames=list(PAYMENT_HASH_FIELDS), lineterminator="\n")
                    writer.writeheader()
                    writer.writerows(rows)
            result = compare_sf_snapshots("payments", before, after, "vouchers_paid")
            ok = (
                not result["sameCanonicalMultiset"]
                and result["addedCanonicalRowInstances"] == 1
                and result["removedCanonicalRowInstances"] == 1
                and result["addedDistinctCanonicalRows"] == 1
                and result["removedDistinctCanonicalRows"] == 1
            )
            check(
                "san francisco snapshot diff",
                ok,
                "one changed canonical payment row is reported as one removed plus one added row instance"
                if ok
                else json.dumps({key: result[key] for key in (
                    "sameCanonicalMultiset", "addedCanonicalRowInstances", "removedCanonicalRowInstances"
                )}),
            )
    except Exception as exc:  # noqa: BLE001
        check("san francisco snapshot diff", False, str(exc))


def main():
    data = load()
    if data is None:
        return 1

    stats = data["stats"]
    totals = stats["totals"]
    methods = stats["methods"]

    # (2) join-method counts sum exactly to the payment count
    method_sum = sum(methods.values())
    payments_count = totals["payments_count"]
    check(
        "join-method counts",
        method_sum == payments_count,
        f"{' + '.join(f'{k}={v}' for k, v in methods.items())} = {method_sum} "
        f"vs payments_count={payments_count}",
    )

    # (3) dv + contracted + unmatched dollar totals vs grand total
    parts_total = dec(totals["dv"]) + dec(totals["contracted"]) + dec(totals["unmatched"])
    grand_total = dec(totals["total"])
    diff = parts_total - grand_total
    check(
        "dollar totals",
        abs(diff) <= CENT,
        f"dv({totals['dv']}) + contracted({totals['contracted']}) + "
        f"unmatched({totals['unmatched']}) = {parts_total} vs total={grand_total} "
        f"(diff={diff})",
    )

    # (4) each year row's components sum to that year's total
    year_failures = []
    for row in stats["years"]:
        y_total = dec(row["total"])
        y_sum = dec(row["dv"]) + dec(row["contracted"]) + dec(row["unmatched"])
        if abs(y_sum - y_total) > CENT:
            year_failures.append(f"{row['year']}: {y_sum} vs {y_total}")
    n_years = len(stats["years"])
    if year_failures:
        check("year totals", False, "; ".join(year_failures))
    else:
        check(
            "year totals",
            True,
            f"all {n_years} years: dv + contracted + unmatched == total within $0.01",
        )

    # (5) vendor-index rows sorted by descending total
    vendors = data["vendors"]["vendors"]
    unsorted = []
    for i in range(1, len(vendors)):
        if dec(vendors[i - 1][2]) < dec(vendors[i][2]):
            unsorted.append(
                f"row {i - 1} ({vendors[i - 1][2]}) < row {i} ({vendors[i][2]})"
            )
    check(
        "vendor sort",
        not unsorted,
        f"{len(vendors)} rows sorted by descending total"
        if not unsorted
        else "; ".join(unsorted[:5]),
    )

    # (6) dv count-share and dollar-share recomputed from parts
    dv_count = totals["dv_count"]
    calc_count_share = (
        Decimal(dv_count) / Decimal(payments_count)
    ).quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP)
    calc_dollar_share = (dec(totals["dv"]) / grand_total).quantize(
        Decimal("0.0001"), rounding=ROUND_HALF_UP
    )
    pub_count_share = dec(totals["dv_count_share"])
    pub_dollar_share = dec(totals["dv_share"])
    check(
        "dv shares",
        calc_count_share == pub_count_share and calc_dollar_share == pub_dollar_share,
        f"count_share calc={calc_count_share} vs published={pub_count_share}; "
        f"dollar_share calc={calc_dollar_share} vs published={pub_dollar_share}",
    )

    # (7) replacement-candidate evidence matches the frozen payment snapshot.
    # The live-voucher count is a time-stamped claim in the artifact; offline
    # verification checks the snapshot counts, exact visible tuple, line number,
    # and internal candidate logic without querying the city again.
    replacement_path = DATA_DIR / "publication-replacements.json"
    try:
        with replacement_path.open(encoding="utf-8") as fh:
            replacement_artifact = json.load(fh)
        rows = replacement_artifact.get("rows", {})
        failures = []
        if rows:
            vouchers = {row.get("voucherNumber", "") for row in rows.values()}
            counts = {v: {"voucher": 0, "exact": 0, "line": None} for v in vouchers}
            with SNAPSHOT_PAYMENTS.open(newline="", encoding="utf-8") as fh:
                for line_no, row in enumerate(csv.DictReader(fh), start=2):
                    voucher = row["voucher_number"]
                    if voucher not in counts:
                        continue
                    counts[voucher]["voucher"] += 1
                    for candidate in rows.values():
                        if candidate.get("voucherNumber") != voucher:
                            continue
                        exact = (
                            dec(row["amount"]) == dec(candidate.get("amount", "0"))
                            and row["check_date"] == candidate.get("checkDate", "")
                            and row["department_name"] == candidate.get("department", "")
                            and row["contract_number"] == candidate.get("contractNumber", "")
                            and row["vendor_name"] == candidate.get("vendor", "")
                        )
                        if exact:
                            counts[voucher]["exact"] += 1
                            if counts[voucher]["line"] is None:
                                counts[voucher]["line"] = line_no
            for row_id, candidate in rows.items():
                voucher = candidate.get("voucherNumber", "")
                actual = counts[voucher]
                expected_candidate = (
                    actual["voucher"] == 1
                    and actual["exact"] == 1
                    and candidate.get("liveVoucherRows") == 1
                )
                if (
                    candidate.get("snapshotVoucherRows") != actual["voucher"]
                    or candidate.get("snapshotExactTupleRows") != actual["exact"]
                    or candidate.get("snapshotLine") != actual["line"]
                    or candidate.get("replacementCandidate") is not expected_candidate
                ):
                    failures.append(
                        f"{row_id}: artifact "
                        f"{candidate.get('snapshotVoucherRows')}/{candidate.get('snapshotExactTupleRows')}/"
                        f"{candidate.get('snapshotLine')}/{candidate.get('replacementCandidate')} vs snapshot "
                        f"{actual['voucher']}/{actual['exact']}/{actual['line']}/{expected_candidate}"
                    )
        check(
            "replacement evidence",
            not failures,
            f"{len(rows)} replacement-evidence row(s) match frozen snapshot"
            if not failures
            else "; ".join(failures[:3]),
        )
    except Exception as exc:  # noqa: BLE001
        check("replacement evidence", False, f"{replacement_path.name}: {exc}")

    check_san_francisco_validation()
    check_san_francisco_snapshot_diff()

    return 0 if all(results) else 1


if __name__ == "__main__":
    sys.exit(main())
