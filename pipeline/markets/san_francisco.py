"""San Francisco market adapter boundary.

San Francisco is the selected second-market candidate because the source itself
separates supplier contracts from voucher-level payments, exposes a stable
contract key on both sides, and explicitly labels direct-payment rows. It is
not compatible with Chicago's Socrata row-watermark watcher: DataSF currently
republishes the payment extract as a full replacement, so Socrata row system
timestamps describe the publication batch rather than row-level creation or
revision. This market therefore uses canonical snapshot digests and multiset
diffs as its change-evidence boundary.
"""

MARKET = {
    "key": "san-francisco",
    "name": "San Francisco",
    "sourceName": "City and County of San Francisco",
    "sourceHost": "https://data.sfgov.org",
    "publicationMode": "snapshot-diff",
    "datasets": {
        "contracts": "cqi5-hm2d",
        "payments": "n9pm-xkyq",
        "purchaseOrders": "p5r5-fd7g",
    },
    "sourceGrain": {
        "payments": "voucher accounting distribution line",
        "contracts": "supplier project-team constituent row",
    },
    "integrationBoundary": {
        "watcher": "snapshot-diff only; Chicago row-watermark ingestion is invalid for this source",
        "snapshotIdentity": "canonical row multiset; Socrata row IDs are publication-local provenance",
        "namespace": "future Convex publication batches and annotations require an explicit market key before activation",
    },
}

PAYMENT_FIELDS = (
    ":id",
    "fiscal_year",
    "department_code",
    "department",
    "program_code",
    "program",
    "character",
    "object",
    "sub_object",
    "purchase_order",
    "vendor",
    "vouchers_paid",
    "voucher",
    "contract_number",
    "contract_title",
    "purchasing_authority_title",
)

CONTRACT_FIELDS = (
    ":id",
    "contract_no",
    "contract_title",
    "term_start_date",
    "term_end_date",
    "contract_type",
    "purchasing_authority",
    "sole_source_flg",
    "department_code",
    "department",
    "prime_contractor",
    "project_team_supplier",
    "project_team_constituent",
    "scope_of_work",
    "agreed_amt",
    "consumed_amt",
    "pmt_amt",
    "remaining_amt",
)

PAYMENT_HASH_FIELDS = tuple(field for field in PAYMENT_FIELDS if field != ":id")
CONTRACT_HASH_FIELDS = tuple(field for field in CONTRACT_FIELDS if field != ":id")

DIRECT_PAYMENT_PURCHASE_ORDER = "Direct Payments"

PATH_REGISTER_MATCHED = "register_matched_contract"
PATH_CONTRACT_UNMATCHED = "contract_key_not_in_register"
PATH_DIRECT_PAYMENT = "direct_payment"
PATH_UNCONTRACTED_PO = "uncontracted_purchase_order"
PAYMENT_PATHS = (
    PATH_REGISTER_MATCHED,
    PATH_CONTRACT_UNMATCHED,
    PATH_DIRECT_PAYMENT,
    PATH_UNCONTRACTED_PO,
)


def canon_contract(value):
    return "".join((value or "").strip().upper().split())


def norm_text(value):
    return " ".join((value or "").split())


def payment_path(row, register_keys):
    contract_key = canon_contract(row.get("contract_number"))
    if contract_key:
        if contract_key in register_keys:
            return PATH_REGISTER_MATCHED, contract_key
        return PATH_CONTRACT_UNMATCHED, contract_key
    if norm_text(row.get("purchase_order")).casefold() == DIRECT_PAYMENT_PURCHASE_ORDER.casefold():
        return PATH_DIRECT_PAYMENT, ""
    return PATH_UNCONTRACTED_PO, ""
