#!/usr/bin/env python3
"""Zero-dependency verification of the published Janus data artifacts."""

import json
import sys
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path

DATA_DIR = Path(__file__).resolve().parent.parent / "docs" / "data"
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

    return 0 if all(results) else 1


if __name__ == "__main__":
    sys.exit(main())
