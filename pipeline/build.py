"""Janus build: normalize + join Chicago contracts/payments, emit static JSON artifacts.

Integrity invariants:
- integer cents for all money math
- every aggregate carries the join method behind it
- bare-year check dates are year-precision, never silently treated as exact days
- "DV" (direct voucher) means no contract number on the payment; it is NOT proof of impropriety
"""
import csv, json, re, sys, unicodedata
from collections import defaultdict, Counter
from datetime import datetime, timezone
from pathlib import Path

RAW = Path("data/raw")
OUT = Path("docs/data")
OUT.mkdir(parents=True, exist_ok=True)

def snapshot_timestamp():
    """Preserve the frozen snapshot timestamp across code-only rebuilds."""
    now = datetime.now(timezone.utc)
    existing = OUT / "stats.json"
    try:
        if existing.exists():
            prior_text = json.loads(existing.read_text())["meta"]["retrieved_at"]
            prior = datetime.fromisoformat(prior_text.replace("Z", "+00:00"))
            newest_input = max((RAW / name).stat().st_mtime for name in ("payments.csv", "contracts.csv"))
            if newest_input <= prior.timestamp():
                return prior_text
    except (OSError, ValueError, KeyError, TypeError):
        pass
    return now.isoformat(timespec="seconds")

RETRIEVED_AT = snapshot_timestamp()

# ---------- normalization ----------

SUFFIXES = {"INC","LLC","LLP","LP","CORP","CORPORATION","CO","COMPANY","LTD","LTD.","PC","PA","PLLC","DBA","USA","US","OF","THE"}
def norm_vendor(name):
    n = unicodedata.normalize("NFKD", (name or "")).upper()
    n = re.sub(r"[^A-Z0-9 ]", " ", n)
    n = re.sub(r"\s+", " ", n).strip()
    words = n.split()
    # strip trailing corporate suffixes, but never strip the whole name
    while len(words) > 1 and words[-1] in SUFFIXES:
        words.pop()
    return " ".join(words) if words else n

def canon_contract(num):
    n = (num or "").strip().upper()
    n = re.sub(r"\s+", "", n)
    return n

def parse_check_date(raw):
    """Return (iso_or_year, precision). Bare 4-digit years are year-precision."""
    s = (raw or "").strip()
    if re.fullmatch(r"\d{4}", s):
        return s, "year"
    m = re.fullmatch(r"(\d{1,2})/(\d{1,2})/(\d{4})", s)
    if m:
        mm, dd, yy = int(m.group(1)), int(m.group(2)), int(m.group(3))
        if 1 <= mm <= 12 and 1 <= dd <= 31:
            return f"{yy:04d}-{mm:02d}-{dd:02d}", "day"
        return s, "unparseable"
    if not s:
        return None, "missing"
    return s, "unparseable"

def cents(raw):
    try:
        return int(round(float((raw or "0").replace(",", "")) * 100))
    except ValueError:
        return 0

def money(c):
    return round(c / 100, 2)

# ---------- load ----------

def load_payments():
    rows = []
    with open(RAW / "payments.csv", newline="") as f:
        for r in csv.DictReader(f):
            rows.append(r)
    return rows

def load_contracts():
    rows = []
    with open(RAW / "contracts.csv", newline="") as f:
        for i, r in enumerate(csv.DictReader(f)):
            r["_row_index"] = i
            rows.append(r)
    return rows

print("loading...", flush=True)
payments = load_payments()
contracts = load_contracts()
print(f"payments={len(payments)} contracts={len(contracts)}", flush=True)

# ---------- index contracts ----------
# contract number -> visible contract-register rows in source order. Chicago
# publishes original awards and modifications as rows in this one register.
contracts_by_num = defaultdict(list)
for c in contracts:
    num = canon_contract(c["purchase_order_contract_number"])
    if num:
        contracts_by_num[num].append(c)

def approval_day(row):
    return (row.get("approval_date") or "")[:10]

def source_order(row):
    return int(row.get("_row_index") or 0)

def earliest_action(rows):
    return min(rows, key=lambda r: (approval_day(r) or "9999-99-99", source_order(r)))

def latest_action(rows):
    return max(rows, key=lambda r: (approval_day(r) or "0000-00-00", source_order(r)))

def initial_action(rows):
    for row in rows:
        if (row.get("revision_number") or "").strip() == "0":
            return row
    return earliest_action(rows)

# ---------- process payments ----------
vendors = defaultdict(lambda: {
    "display": Counter(), "total_c": 0, "dv_c": 0, "contracted_c": 0, "unmatched_c": 0,
    "count": 0, "dv_count": 0, "depts": Counter(), "contracts": Counter(),
    "years": defaultdict(lambda: {"total_c": 0, "dv_c": 0}),
    "top_payments": [],  # (amount_c, date, precision, contract, dept)
})
depts = defaultdict(lambda: {"total_c": 0, "dv_c": 0, "contracted_c": 0, "count": 0, "vendors": Counter()})
years = defaultdict(lambda: {"total_c": 0, "dv_c": 0, "contracted_c": 0, "unmatched_c": 0, "count": 0, "dv_count": 0})
methods = Counter()
date_precision = Counter()
totals = {"count": 0, "total_c": 0, "dv_c": 0, "dv_count": 0, "contracted_c": 0, "unmatched_c": 0, "unmatched_count": 0}
dv_vendor_totals = defaultdict(int)
big_dv_payments = []
unmatched_numbers = Counter()

for p in payments:
    amt = cents(p["amount"])
    raw_date, prec = parse_check_date(p["check_date"])
    year = raw_date[:4] if raw_date and re.match(r"\d{4}", raw_date) else "unknown"
    date_precision[prec] += 1
    vraw = (p["vendor_name"] or "").strip()
    vkey = norm_vendor(vraw) or "UNKNOWN"
    dept = (p["department_name"] or "").strip() or "(unattributed)"
    cnum_raw = (p["contract_number"] or "").strip()
    cnum = canon_contract(cnum_raw)

    if cnum == "DV" or cnum == "":
        method = "direct_voucher" if cnum == "DV" else "blank_contract_number"
    elif cnum in contracts_by_num:
        method = "contract_number_exact"
    else:
        method = "unmatched_number"
        unmatched_numbers[cnum] += 1
    methods[method] += 1

    is_dv = method in ("direct_voucher", "blank_contract_number")
    is_exact = method == "contract_number_exact"

    totals["count"] += 1
    totals["total_c"] += amt
    if is_dv:
        totals["dv_c"] += amt; totals["dv_count"] += 1
    elif is_exact:
        totals["contracted_c"] += amt
    else:
        totals["unmatched_c"] += amt; totals["unmatched_count"] += 1

    y = years[year]
    y["total_c"] += amt; y["count"] += 1
    if is_dv: y["dv_c"] += amt; y["dv_count"] += 1
    elif is_exact: y["contracted_c"] += amt
    else: y["unmatched_c"] += amt

    v = vendors[vkey]
    v["display"][vraw] += 1
    v["total_c"] += amt; v["count"] += 1
    if is_dv: v["dv_c"] += amt; v["dv_count"] += 1
    elif is_exact: v["contracted_c"] += amt; v["contracts"][cnum] += 1
    else: v["unmatched_c"] += amt
    v["depts"][dept] += 1
    vy = v["years"][year]
    vy["total_c"] += amt
    if is_dv: vy["dv_c"] += amt
    # keep up to 8 largest payments per vendor
    entry = (amt, raw_date or "", prec, cnum_raw or ("DV" if is_dv else ""), dept)
    if len(v["top_payments"]) < 8:
        v["top_payments"].append(entry)
        v["top_payments"].sort(key=lambda e: -e[0])
    elif amt > v["top_payments"][-1][0]:
        v["top_payments"][-1] = entry
        v["top_payments"].sort(key=lambda e: -e[0])

    d = depts[dept]
    d["total_c"] += amt; d["count"] += 1; d["vendors"][vkey] += 1
    if is_dv: d["dv_c"] += amt
    elif is_exact: d["contracted_c"] += amt

    if is_dv:
        dv_vendor_totals[vkey] += amt
        if amt >= 100000_00:  # $100k+ single uncontracted payments
            big_dv_payments.append({"amount": money(amt), "date": raw_date, "precision": prec,
                                    "vendor": vkey, "display": vraw, "dept": dept,
                                    "voucher": p.get("voucher_number") or ""})

print(f"join methods: {dict(methods)}", flush=True)

# ---------- contracts rollups ----------
# Chicago's register contains both original awards and signed modification rows.
# `award_amount` on a summary is therefore the signed sum of all visible rows for
# that contract number, never merely the amount on the latest modification.
contract_summaries = {}
for num, rows in contracts_by_num.items():
    revision_zero = next((r for r in rows if (r.get("revision_number") or "").strip() == "0"), None)
    first = initial_action(rows)
    latest = latest_action(rows)
    visible_total_c = sum(cents(r.get("award_amount")) for r in rows)
    contract_summaries[num] = {
        "number": num,
        "revisions": len(rows),
        "type": first.get("contract_type") or "",
        "description": (first.get("purchase_order_description") or "")[:160],
        "vendor": first.get("vendor_name") or "",
        "vendor_key": norm_vendor(first.get("vendor_name") or ""),
        "department": first.get("department") or "",
        "award_amount": money(visible_total_c),
        "initial_award_amount": money(cents(revision_zero.get("award_amount"))) if revision_zero else None,
        "latest_action_amount": money(cents(latest.get("award_amount"))),
        "approval_date": approval_day(first),
        "latest_action_date": approval_day(latest),
        "has_initial_award": revision_zero is not None,
        "start_date": (first.get("start_date") or "")[:10],
        "end_date": (latest.get("end_date") or "")[:10],
        "procurement_type": first.get("procurement_type") or "",
    }

# recent awards feed: initial award rows only, so modifications are not
# mislabeled as new awards. The amount shown here is the revision-zero amount,
# not the later visible modification total.
recent_awards = sorted(
    (cs for cs in contract_summaries.values()
     if cs["has_initial_award"] and cs["approval_date"]),
    key=lambda c: c["approval_date"], reverse=True)[:60]

# ---------- emit artifacts ----------

def top_display(counter):
    return counter.most_common(1)[0][0] if counter else ""

# vendor index: compact arrays [key, display, total, dv, count]
vindex = []
for key, v in vendors.items():
    vindex.append([key, top_display(v["display"]), money(v["total_c"]), money(v["dv_c"]), v["count"]])
vindex.sort(key=lambda r: -r[2])

# vendor details for top 400 by total + top 200 by dv (union)
top_keys = {r[0] for r in vindex[:400]}
dv_sorted = sorted(dv_vendor_totals.items(), key=lambda kv: -kv[1])
top_keys |= {k for k, _ in dv_sorted[:200]}

vdetail = {}
for key in top_keys:
    v = vendors[key]
    vcontracts = []
    for cnum, cnt in v["contracts"].most_common(12):
        cs = contract_summaries.get(cnum)
        if cs:
            vcontracts.append(cs)
    vdetail[key] = {
        "display": top_display(v["display"]),
        "total": money(v["total_c"]), "dv": money(v["dv_c"]),
        "contracted": money(v["contracted_c"]), "unmatched": money(v["unmatched_c"]),
        "count": v["count"], "dv_count": v["dv_count"],
        "dv_share": round(v["dv_c"] / v["total_c"], 4) if v["total_c"] > 0 else None,
        "depts": [{"name": n, "count": c} for n, c in v["depts"].most_common(8)],
        "years": {yr: {"total": money(vv["total_c"]), "dv": money(vv["dv_c"])} for yr, vv in sorted(v["years"].items()) if yr != "unknown"},
        "contracts": vcontracts,
        "top_payments": [
            {"amount": money(a), "date": dt, "precision": pr, "contract": cn, "dept": dp}
            for a, dt, pr, cn, dp in v["top_payments"]
        ],
    }

dept_list = []
for name, d in depts.items():
    dept_list.append({
        "name": name, "total": money(d["total_c"]), "dv": money(d["dv_c"]),
        "contracted": money(d["contracted_c"]), "count": d["count"],
        "dv_share": round(d["dv_c"] / d["total_c"], 4) if d["total_c"] > 0 else None,
        "vendor_count": len(d["vendors"]),
    })
dept_list.sort(key=lambda r: -r["total"])

year_list = []
for yr in sorted(years):
    if yr == "unknown":
        continue
    yy = years[yr]
    year_list.append({
        "year": yr, "total": money(yy["total_c"]), "dv": money(yy["dv_c"]),
        "contracted": money(yy["contracted_c"]), "unmatched": money(yy["unmatched_c"]),
        "count": yy["count"], "dv_count": yy["dv_count"],
        "dv_share": round(yy["dv_c"] / yy["total_c"], 4) if yy["total_c"] > 0 else None,
    })

big_dv_payments.sort(key=lambda r: -r["amount"])

meta = {
    "retrieved_at": RETRIEVED_AT,
    "sources": {
        "contracts": {"dataset": "rsxa-ify5", "rows": len(contracts), "url": "https://data.cityofchicago.org/resource/rsxa-ify5.json"},
        "payments": {"dataset": "s4vu-giwb", "rows": len(payments), "url": "https://data.cityofchicago.org/resource/s4vu-giwb.json"},
    },
}

stats = {
    "meta": meta,
    "totals": {
        "payments_count": totals["count"],
        "total": money(totals["total_c"]),
        "dv": money(totals["dv_c"]), "dv_count": totals["dv_count"],
        "dv_share": round(totals["dv_c"] / totals["total_c"], 4) if totals["total_c"] else None,
        "dv_count_share": round(totals["dv_count"] / totals["count"], 4) if totals["count"] else None,
        "contracted": money(totals["contracted_c"]),
        "unmatched": money(totals["unmatched_c"]), "unmatched_count": totals["unmatched_count"],
    },
    "methods": dict(methods),
    "date_precision": dict(date_precision),
    "years": year_list,
    "unmatched_numbers_top": [{"number": n, "count": c} for n, c in unmatched_numbers.most_common(15)],
    "vendor_count": len(vendors),
    "contract_count": len(contract_summaries),
}

def dump(name, obj):
    p = OUT / name
    p.write_text(json.dumps(obj, separators=(",", ":")))
    print(f"  wrote {p} ({p.stat().st_size // 1024}KB)", flush=True)

dump("stats.json", stats)
dump("vendors.json", {"meta": meta, "vendors": vindex})
dump("vendor_details.json", {"meta": meta, "vendors": vdetail})
dump("departments.json", {"meta": meta, "departments": dept_list})
dump("uncontracted.json", {"meta": meta, "top_vendors": [
    {"key": k, "display": top_display(vendors[k]["display"]), "dv": money(amt),
     "dv_count": vendors[k]["dv_count"], "total": money(vendors[k]["total_c"])}
    for k, amt in dv_sorted[:100]
], "large_payments": big_dv_payments[:200]})
dump("awards.json", {"meta": meta, "recent": recent_awards})

print("HEADLINE:", json.dumps(stats["totals"], indent=1)[:600], flush=True)
print("BUILD OK", flush=True)
