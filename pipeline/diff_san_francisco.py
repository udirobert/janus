"""Compare two immutable San Francisco snapshot files as canonical row multisets."""
import argparse
import json
import sys
from collections import Counter
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path

from markets.san_francisco import CONTRACT_HASH_FIELDS, PAYMENT_HASH_FIELDS
from validate_san_francisco import iter_gzip_csv, multiset_digest, row_hash


def hash_multiset(path, fields):
    counts = Counter()
    examples = {}
    rows = 0
    for row in iter_gzip_csv(path):
        digest = row_hash(row, fields)
        counts[digest] += 1
        examples.setdefault(digest, row)
        rows += 1
    return counts, examples, rows


def amount_value(row, amount_field):
    if not amount_field or not row.get(amount_field):
        return Decimal("0")
    return Decimal(row[amount_field])


def sample(counter, examples, amount_field, limit=10):
    rows = []
    for digest, multiplicity in counter.items():
        row = dict(examples[digest])
        row["canonicalRowSha256"] = digest
        row["multiplicity"] = multiplicity
        rows.append(row)
    rows.sort(key=lambda row: abs(amount_value(row, amount_field)) * Decimal(row["multiplicity"]), reverse=True)
    return rows[:limit]


def compare(kind, before_path, after_path, amount_field):
    fields = PAYMENT_HASH_FIELDS if kind == "payments" else CONTRACT_HASH_FIELDS
    before_counts, before_examples, before_rows = hash_multiset(before_path, fields)
    after_counts, after_examples, after_rows = hash_multiset(after_path, fields)
    added = after_counts - before_counts
    removed = before_counts - after_counts
    before_digest = multiset_digest(before_path, fields)
    after_digest = multiset_digest(after_path, fields)
    return {
        "artifactType": "janus-market-snapshot-diff",
        "artifactVersion": 1,
        "generatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "market": "san-francisco",
        "kind": kind,
        "comparisonSemantics": "canonical row multiset diff; changed source content appears as removed plus added row instances, not as a proven in-place modification",
        "before": {
            "path": str(before_path),
            "rows": before_rows,
            **before_digest,
        },
        "after": {
            "path": str(after_path),
            "rows": after_rows,
            **after_digest,
        },
        "sameCanonicalMultiset": before_digest["canonicalRowMultisetSha256"] == after_digest["canonicalRowMultisetSha256"],
        "addedCanonicalRowInstances": sum(added.values()),
        "removedCanonicalRowInstances": sum(removed.values()),
        "addedDistinctCanonicalRows": len(added),
        "removedDistinctCanonicalRows": len(removed),
        "sampleAddedRows": sample(added, after_examples, amount_field),
        "sampleRemovedRows": sample(removed, before_examples, amount_field),
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--kind", choices=("payments", "contracts"), required=True)
    parser.add_argument("--before", required=True)
    parser.add_argument("--after", required=True)
    parser.add_argument("--amount-field", default="")
    parser.add_argument("--out")
    args = parser.parse_args()
    before = Path(args.before)
    after = Path(args.after)
    if not before.exists() or not after.exists():
        raise SystemExit("both --before and --after snapshot files must exist")
    if args.kind == "payments" and not args.amount_field:
        args.amount_field = "vouchers_paid"
    if args.kind == "contracts" and not args.amount_field:
        args.amount_field = "agreed_amt"
    result = compare(args.kind, before, after, args.amount_field)
    text = json.dumps(result, indent=2) + "\n"
    if args.out:
        out = Path(args.out)
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(text)
        print(f"wrote {out}")
    else:
        print(text, end="")
    return 0


if __name__ == "__main__":
    sys.exit(main())
