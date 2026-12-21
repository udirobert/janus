"""Top up advisory.json so the true top-30 vendors by total all carry advisory notes."""
import json, os, time, urllib.request
from pathlib import Path

ENDPOINT = "https://api.fireworks.ai/inference/v1/chat/completions"
KEY = os.environ.get("FIREWORKS_API_KEY")
if not KEY:
    raise SystemExit("no key")

def call(prompt, max_tokens=1400):
    body = json.dumps({
        "model": "auto",
        "messages": [{"role": "user", "content": prompt + "\n\nWrite 2-3 plain sentences only. No markdown, no lists, no headers."}],
        "temperature": 0, "max_tokens": max_tokens, "reasoning_effort": "low",
    }).encode()
    req = urllib.request.Request(ENDPOINT, data=body, headers={
        "Authorization": f"Bearer {KEY}", "Content-Type": "application/json",
        "x-nexus-providers": "fireworks"})
    started = time.perf_counter()
    with urllib.request.urlopen(req, timeout=120) as r:
        resp = json.loads(r.read().decode())
    content = (resp["choices"][0]["message"].get("content") or "").strip()
    if not content:
        raise RuntimeError("empty")
    usage = resp.get("usage") or {}
    return content, {"served_model": resp.get("model"), "latency_ms": round((time.perf_counter()-started)*1000, 1),
                     "total_tokens": usage.get("total_tokens")}

RULES = ("You are writing an advisory note for a civic data explorer about Chicago public spending. "
    "Use ONLY the numbers given below — never invent facts, vendors, contracts or explanations. "
    "Never accuse any vendor or official of wrongdoing. A direct voucher (DV) is a legitimate payment "
    "instrument; note that context. You may point out what a careful reader would verify next. ")

adv_path = Path("docs/data/advisory.json")
adv = json.loads(adv_path.read_text())
vd = json.loads(Path("docs/data/vendor_details.json").read_text())["vendors"]
vendors = json.loads(Path("docs/data/vendors.json").read_text())["vendors"]
top30 = [r[0] for r in vendors[:30]]
missing = [k for k in top30 if k not in adv["items"]]
print(f"missing: {len(missing)}", flush=True)
receipts = json.loads(Path("data/advisory_receipts.json").read_text())
for i, k in enumerate(missing):
    if k not in vd:
        print(f"  skip {k[:40]} (no detail)", flush=True)
        continue
    v = vd[k]
    prompt = (RULES + f"\nNumbers for vendor \"{v['display']}\": {v['count']:,} payment rows totaling ${v['total']:,.0f}. "
              f"Of that, ${v['dv']:,.0f} ({(v['dv_share'] or 0)*100:.1f}%) arrived as direct vouchers with no contract number, "
              f"and ${v['contracted']:,.0f} was tied to contract numbers in the register. "
              f"The register shows {len(v['contracts'])} distinct contract numbers associated with this vendor's payments. "
              "Write a short plain-language reading of the balance between contracted and uncontracted money here, "
              "including what a careful reader would verify next.")
    try:
        text, rcpt = call(prompt)
        adv["items"][k] = text
        receipts.append({"subject": k, **rcpt})
        print(f"  {i+1}/{len(missing)} {k[:40]}", flush=True)
    except Exception as e:
        print(f"  fail {k[:30]}: {e}", flush=True)
adv_path.write_text(json.dumps(adv, separators=(",", ":")))
Path("data/advisory_receipts.json").write_text(json.dumps(receipts, indent=1))
print(f"advisory now covers {sum(1 for k in top30 if k in adv['items'])}/30 top vendors", flush=True)
