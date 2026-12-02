"""Refresh and validate posting-volume data for the additional preprint servers."""

import argparse
import json
from collections import Counter
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

from . import crossref_sources as crossref
from .analysis import month_end
from .api import calendar_months, write_bytes
from .native_sources import ARXIV_REPORT, EARTHARXIV_FEED, arxiv_counts, eartharxiv_postings

SERVERS = {
    "arxiv": "arXiv",
    "ssrn": "SSRN",
    "research-square": "Research Square",
    "chemrxiv": "ChemRxiv",
    "psyarxiv": "PsyArXiv",
    "socarxiv": "SocArXiv",
    "eartharxiv": "EarthArXiv",
    "techrxiv": "TechRxiv",
    "preprints-org": "Preprints.org",
}
CROSSREF_SOURCE = ("Crossref", "https://www.crossref.org/documentation/retrieve-metadata/rest-api/")
SOURCES = {
    "arxiv": ("Submission statistics", ARXIV_REPORT),
    "eartharxiv": ("OAI-PMH", EARTHARXIV_FEED),
}


def posting_counts(dates, cutoff):
    years = Counter(int(day[:4]) for day in dates)
    monthly = Counter(day[:7] for day in dates if len(day) >= 7)
    first = date.fromisoformat(min(monthly) + "-01") if monthly else None
    rows = [[start.isoformat()[:7], monthly[start.isoformat()[:7]]]
            for start, _ in calendar_months(first, cutoff)] if first else None
    return years, rows


def volume_scope(server, records, queried_through):
    through = queried_through
    if server == "arxiv":
        monthly = [[key, count] for key, count in sorted(records.items())]
        through = month_end(date.fromisoformat(monthly[-1][0] + "-01"))
        years = Counter()
        for key, count in monthly:
            years[int(key[:4])] += count
    elif server == "ssrn":
        first = min(int(year) for year, count in records.items() if count)
        years = {int(year): count for year, count in records.items() if int(year) >= first}
        monthly = None
    else:
        dates = list(records.values()) if server == "eartharxiv" else [row[1] for row in records.values()]
        if server != "eartharxiv":
            newest_date = max(day for day in dates if len(day) == 10)
            newest = date.fromisoformat(newest_date)
            # Leave a stale registry's tail blank instead of filling it with apparent zero-posting months.
            if newest < through - timedelta(days=45):
                through = newest
        years, monthly = posting_counts(dates, through)

    first_year = min(years)
    source, url = SOURCES.get(server, CROSSREF_SOURCE)
    first_month = monthly[0][0] if monthly else f"{first_year}-01"
    return {
        "id": server, "server": server, "label": SERVERS[server],
        "through": through.isoformat(), "queried_through": queried_through.isoformat(),
        "start": first_month + "-01", "source": source, "source_url": url,
        "monthly": monthly, "years": [[year, years.get(year, 0)] for year in range(first_year, max(years) + 1)],
        "total": sum(years.values()), "publication_available": False,
    }


def validate(snapshot):
    if snapshot["schema"] != 1 or [scope["id"] for scope in snapshot["scopes"]] != list(SERVERS):
        raise ValueError("Unexpected source set or schema")
    for scope in snapshot["scopes"]:
        start = date.fromisoformat(scope["start"])
        through = date.fromisoformat(scope["through"])
        cutoff = date.fromisoformat(scope["queried_through"])
        years = scope["years"]
        if not start <= through <= cutoff:
            raise ValueError(f"Invalid coverage for {scope['label']}")
        if (not years or years[-1][0] > through.year
                or [year for year, _ in years] != list(range(years[0][0], years[-1][0] + 1))
                or any(not isinstance(count, int) or count < 0 for _, count in years)
                or sum(count for _, count in years) != scope["total"] or scope["total"] <= 0):
            raise ValueError(f"Invalid totals for {scope['label']}")
        rows = scope["monthly"]
        if rows:
            expected = [month.isoformat()[:7] for month, _ in calendar_months(start, through)]
            if [month for month, _ in rows] != expected:
                raise ValueError(f"Missing covered months in {scope['label']}")
            if any(count < 0 for _, count in rows) or sum(count for _, count in rows) > scope["total"]:
                raise ValueError(f"Invalid monthly totals for {scope['label']}")


def update(cache, source, through):
    path = cache / f"{source}.json.gz"
    previous, records = crossref.load(path)
    if previous == through:
        return
    if previous and previous > through:
        raise ValueError(f"{SERVERS[source]} already contains data past {through}")
    if source == "arxiv":
        updated = arxiv_counts(through)
    elif source == "eartharxiv":
        updated = eartharxiv_postings(through, previous, records)
    else:
        crossref.update(source, through, path)
        return
    crossref.save(path, through, updated)


def build(cache):
    scopes = []
    for source in SERVERS:
        path = cache / f"{source}.json.gz"
        through, records = crossref.load(path)
        if not records:
            raise ValueError(f"Missing cached source {source}")
        scopes.append(volume_scope(source, records, through))
    snapshot = {"schema": 1, "scopes": scopes}
    validate(snapshot)
    return snapshot


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--through", type=date.fromisoformat, default=datetime.now(UTC).date() - timedelta(days=1))
    parser.add_argument("--cache", type=Path, default=Path("data/servers"))
    parser.add_argument("--output", type=Path, default=Path("docs/servers.json"))
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--offline", action="store_true")
    mode.add_argument("--check", action="store_true")
    args = parser.parse_args()
    if args.check:
        validate(json.loads(args.output.read_bytes()))
        print(f"Validated {args.output}")
        return
    if not args.offline:
        if args.through >= datetime.now(UTC).date():
            parser.error("--through must be a completed UTC day.")
        for source in SERVERS:
            try:
                update(args.cache, source, args.through)
            except (OSError, KeyError, ValueError, RuntimeError) as error:
                if not (args.cache / f"{source}.json.gz").exists():
                    raise
                print(f"Warning: {SERVERS[source]} refresh failed; retaining its previous snapshot: {error}", flush=True)
    snapshot = build(args.cache)
    write_bytes(args.output, (json.dumps(snapshot, separators=(",", ":")) + "\n").encode())
    print(f"Wrote {len(snapshot['scopes'])} extended source series to {args.output}")


if __name__ == "__main__":
    main()
