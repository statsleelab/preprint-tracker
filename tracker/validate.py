"""Check invariants in the public aggregate snapshot."""

import json
import sys
from collections import Counter
from datetime import date, datetime
from pathlib import Path


def require(condition, message):
    if not condition:
        raise ValueError(message)


def check_rates(rates, total, context):
    require(len(rates) == 3, f"{context}: expected three follow-up windows")
    require(all(0 <= hits <= eligible <= total for hits, eligible in rates), f"{context}: invalid rates")


def validate(data):
    require(data["schema"] == 1, "Unrecognized schema")
    through = date.fromisoformat(data["through"])
    updated = datetime.fromisoformat(data["updated_at"])
    require(updated.tzinfo and updated.date() > through, "Invalid refresh timestamp or cutoff")
    scopes = {scope["id"]: scope for scope in data["scopes"]}
    require(len(scopes) == len(data["scopes"]), "Duplicate scope")
    for identifier in ("all", "biorxiv", "medrxiv"):
        require(scopes[identifier]["publication_available"], f"{identifier}: publication statistics missing")
        require(scopes[identifier]["monthly"], f"{identifier}: posting months missing")
    monthly_sum = Counter(dict(scopes["biorxiv"]["monthly"]))
    monthly_sum.update(dict(scopes["medrxiv"]["monthly"]))
    require(dict(monthly_sum) == dict(scopes["all"]["monthly"]), "Combined monthly series disagrees with server totals")
    require(sum(scopes[server]["linked"] for server in ("biorxiv", "medrxiv")) == scopes["all"]["linked"],
            "Combined links disagree with server totals")
    require(any(scope["id"].startswith("biorxiv/") for scope in scopes.values()), "Missing bioRxiv categories")
    require(any(scope["id"].startswith("medrxiv/") for scope in scopes.values()), "Missing medRxiv categories")

    for scope in scopes.values():
        identifier = scope["id"]
        require(date.fromisoformat(scope["through"]) <= through, f"{identifier}: coverage extends past cutoff")
        years = scope["years"]
        require(bool(years) and sum(row[1] for row in years) == scope["total"], f"{identifier}: invalid annual totals")
        if scope["monthly"]:
            require(sum(row[1] for row in scope["monthly"]) == scope["total"], f"{identifier}: invalid monthly totals")
        if not scope["publication_available"]:
            continue
        require(sum(row[2] for row in years) == scope["linked"], f"{identifier}: invalid annual links")
        for year, total, links, rates in years:
            require(0 <= links <= total, f"{identifier}/{year}: invalid counts")
            check_rates(rates, total, f"{identifier}/{year}")
        check_rates(scope["rates"], scope["total"], identifier)
        require(sum(scope["delays"]) == scope["delay_count"], f"{identifier}: invalid delay distribution")
        curve = scope["survival"]
        require(all(0 <= p <= 1 and 0 <= risk <= scope["total"] for _, p, risk in curve),
                f"{identifier}: invalid survival probability or risk set")
        require(all(m2 > m1 and p2 <= p1 and n2 <= n1 for (m1, p1, n1), (m2, p2, n2) in zip(curve, curve[1:])),
                f"{identifier}: survival or risk set is not monotonic")


if __name__ == "__main__":
    path = Path(sys.argv[1])
    validate(json.loads(path.read_text()))
    print(f"Validated {path}")
