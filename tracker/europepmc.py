"""Count preprints with a published version in Europe PMC, by server and posting year."""

import argparse
import json
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from urllib.parse import quote

from .api import get, write_bytes

EUROPE_PMC = "https://www.ebi.ac.uk/europepmc/webservices/rest"
SOURCE_URL = "https://europepmc.org/Preprints"
# Europe PMC publisher name and the first year to query, for servers it indexes in full.
SERVERS = {
    "research-square": ("Research Square", 2018),
    "preprints-org": ("Preprints.org", 2016),
    "psyarxiv": ("PsyArXiv", 2016),
}


def hit_count(query, request=get):
    payload = json.loads(request("/search?format=json&pageSize=1&query=" + quote(query), root=EUROPE_PMC))
    count = payload.get("hitCount")
    if not isinstance(count, int) or count < 0:
        raise ValueError("Europe PMC did not return a hit count")
    return count


def link_counts(server, through, request=get):
    publisher, first = SERVERS[server]
    rows = []
    for year in range(first, through.year + 1):
        end = min(through, date(year, 12, 31))
        cohort = f'SRC:PPR AND PUBLISHER:"{publisher}" AND FIRST_PDATE:[{year}-01-01 TO {end.isoformat()}]'
        total = hit_count(cohort, request)
        linked = hit_count(cohort + " AND HAS_PUBLISHED_VERSION:y", request) if total else 0
        if total or rows:
            rows.append([year, total, linked])
    if not rows:
        raise ValueError(f"Europe PMC returned no preprints for {publisher}")
    return rows


def validate(snapshot):
    if snapshot["schema"] != 1 or not snapshot["scopes"]:
        raise ValueError("Unexpected link snapshot schema")
    date.fromisoformat(snapshot["through"])
    for scope in snapshot["scopes"]:
        years = scope["years"]
        if scope["id"] not in SERVERS or not years:
            raise ValueError(f"Unexpected link scope {scope['id']}")
        date.fromisoformat(scope["through"])
        if ([year for year, _, _ in years] != list(range(years[0][0], years[-1][0] + 1))
                or any(not 0 <= linked <= total for _, total, linked in years)):
            raise ValueError(f"Invalid link counts for {scope['label']}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--through", type=date.fromisoformat, default=datetime.now(UTC).date() - timedelta(days=1))
    parser.add_argument("--output", type=Path, default=Path("docs/links.json"))
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    previous = json.loads(args.output.read_bytes()) if args.output.exists() else None
    if args.check:
        validate(previous)
        print(f"Validated {args.output}")
        return
    retained = {scope["id"]: scope for scope in previous["scopes"]} if previous else {}
    scopes = []
    for server, (label, _) in SERVERS.items():
        try:
            scopes.append({"id": server, "label": label, "through": args.through.isoformat(),
                           "years": link_counts(server, args.through)})
        except (OSError, KeyError, ValueError, RuntimeError) as error:
            if server not in retained:
                raise
            print(f"Warning: {label} link refresh failed; retaining its previous counts: {error}", flush=True)
            scopes.append(retained[server])
    snapshot = {"schema": 1, "source": "Europe PMC", "source_url": SOURCE_URL,
                "through": args.through.isoformat(), "scopes": scopes}
    validate(snapshot)
    write_bytes(args.output, (json.dumps(snapshot, separators=(",", ":")) + "\n").encode())
    print(f"Wrote journal-link counts for {len(scopes)} servers to {args.output}")


if __name__ == "__main__":
    main()
