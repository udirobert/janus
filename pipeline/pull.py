"""Pull Chicago contracts + payments from Socrata as paged CSV. Zero-dep."""
import csv, io, json, sys, time, urllib.request

BASE = "https://data.cityofchicago.org/resource"
DATASETS = {
    "contracts": "rsxa-ify5",
    "payments": "s4vu-giwb",
}
PAGE = 50000

def pull(name, dsid, out_path):
    rows_written = 0
    offset = 0
    header = None
    with open(out_path, "w", newline="") as f:
        writer = None
        while True:
            url = f"{BASE}/{dsid}.csv?$limit={PAGE}&$offset={offset}&$order=:id"
            for attempt in range(4):
                try:
                    with urllib.request.urlopen(url, timeout=120) as r:
                        text = r.read().decode("utf-8")
                    break
                except Exception as e:
                    print(f"  retry {attempt+1} at offset {offset}: {e}", flush=True)
                    time.sleep(2 * (attempt + 1))
            else:
                raise SystemExit(f"failed pulling {name} at offset {offset}")
            reader = csv.reader(io.StringIO(text))
            batch = list(reader)
            if not batch:
                break
            if header is None:
                header = batch[0]
                writer = csv.writer(f)
                writer.writerow(header)
                data_rows = batch[1:]
            else:
                # subsequent pages repeat the header row
                data_rows = batch[1:] if batch[0] == header else batch
            if not data_rows:
                break
            writer.writerows(data_rows)
            rows_written += len(data_rows)
            print(f"  {name}: {rows_written} rows (offset {offset})", flush=True)
            if len(data_rows) < PAGE:
                break
            offset += PAGE
    print(f"DONE {name}: {rows_written} rows -> {out_path}", flush=True)

if __name__ == "__main__":
    name = sys.argv[1]
    pull(name, DATASETS[name], f"data/raw/{name}.csv")
