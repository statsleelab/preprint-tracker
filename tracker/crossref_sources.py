"""Collect posting metadata from the public Crossref REST API."""

import gzip
import json
import os
import re
import time
from datetime import date, timedelta
from pathlib import Path
from urllib.parse import urlencode

from .analysis import add_months
from .api import get, write_bytes

CROSSREF = "https://api.crossref.org"
PREFIXES = {
    "preprints-org": ("10.20944", "preprints"),
    "techrxiv": ("10.36227", "techrxiv."),
    "chemrxiv": ("10.26434", "chemrxiv"),
    "psyarxiv": ("10.31234", "osf.io/"),
    "socarxiv": ("10.31235", "osf.io/"),
    # Research Square DOIs used the rs.2 stem until early 2020 and rs.3 afterwards.
    "research-square": ("10.21203", ("rs.2.", "rs.3.")),
}
FIRST_YEAR = {
    "preprints-org": 2016, "techrxiv": 2019, "chemrxiv": 2017,
    "psyarxiv": 2016, "socarxiv": 2016, "research-square": 2018,
}
# Stage large histories in daily batches so they can be refreshed within one workflow run.
SEED_MONTHS = {"preprints-org": 13, "chemrxiv": 13, "psyarxiv": 13, "socarxiv": 13, "research-square": 6}
VERSION = re.compile(r"[-./_]v(\d+)$")
# The anonymous Crossref pool permits one request per second and one concurrent request.
MIN_INTERVAL = 1.1
PAGE_SIZE = 1000


def request(filters, **parameters):
    email = os.getenv("CROSSREF_MAILTO")
    if email:
        parameters["mailto"] = email
    parameters["filter"] = ",".join(filters)
    started = time.monotonic()
    response = json.loads(get("/works?" + urlencode(parameters), root=CROSSREF))
    time.sleep(max(0, MIN_INTERVAL - (time.monotonic() - started)))
    if response.get("status") != "ok" or response.get("message-type") != "work-list":
        raise ValueError("Crossref did not return a work list")
    return response["message"]


def posting_date(record):
    parts = record.get("posted", {}).get("date-parts", [[]])[0]
    if not parts or parts[0] is None:
        return None
    if None in parts:
        parts = parts[:parts.index(None)]
    start = date(*([*parts, 1, 1][:3]))
    return start.isoformat()[: {1: 4, 2: 7, 3: 10}[len(parts)]]


def canonical_doi(value):
    match = VERSION.search(value)
    return (value[:match.start()], int(match[1])) if match else (value, 1)


def harvest(source, through, stored=None, *, from_posted=None, from_index=None):
    prefix, stem = PREFIXES[source]
    stems = tuple(f"{prefix}/{part}" for part in ([stem] if isinstance(stem, str) else stem))
    filters = [f"prefix:{prefix}", "type:posted-content", f"until-posted-date:{through}"]
    if from_posted:
        filters.append(f"from-posted-date:{from_posted}")
    if from_index:
        filters.append(f"from-index-date:{from_index}")
    records = stored.copy() if stored else {}
    cursor = "*"
    seen = set()
    expected = None
    while True:
        result = request(filters, cursor=cursor, rows=PAGE_SIZE, select="DOI,posted")
        items = result["items"]
        total = result["total-results"]
        expected = total if expected is None else min(expected, total)
        if items and all(item["DOI"].lower() in seen for item in items):
            raise ValueError(f"Crossref repeated an entire cursor page for {source}")
        for item in items:
            doi = item["DOI"].lower()
            seen.add(doi)
            if not doi.startswith(stems):
                continue
            posted = posting_date(item)
            if posted is None or posted > through.isoformat():
                continue
            base, version = canonical_doi(doi)
            if version != 1:
                continue
            if base not in records or (version, posted) <= tuple(records[base]):
                records[base] = (version, posted)
        if len(seen) >= expected:
            break
        if not items:
            raise ValueError(f"Crossref only returned {len(seen):,} of {expected:,} DOI records for {source}")
        cursor = result["next-cursor"]
        if not cursor:
            raise ValueError(f"Missing Crossref cursor for {source}")
    return records


def bootstrap(source, since, through, cache):
    records = {}
    begin = since
    while begin <= through:
        end = min(through, add_months(begin, 3) - timedelta(days=1))
        path = cache / ".bootstrap" / source / f"{begin}_{end}.json.gz"
        _, batch = load(path)
        if batch is None:
            batch = harvest(source, end, from_posted=begin)
            save(path, end, batch)
        for identifier, record in batch.items():
            if identifier not in records or tuple(record) < tuple(records[identifier]):
                records[identifier] = record
        print(f"{source}: through {end}, {len(records):,} first-version DOIs", flush=True)
        begin = end + timedelta(days=1)
    return records


def ssrn_years(as_of, previous=None, stored=None):
    years = dict(stored or {})
    # SSRN's posted dates can contain just a year and cannot resolve monthly volume.
    # Refresh the current and previous year and rotate through older years.
    if previous is None:
        refresh_years = range(1994, as_of.year + 1)
    else:
        candidates = range(1994, as_of.year)
        old_year_index = as_of.toordinal() % len(candidates)
        refresh_years = sorted({candidates[old_year_index], as_of.year - 1, as_of.year})
    for year in refresh_years:
        begin = date(year, 1, 1)
        end = min(as_of, date(year, 12, 31))
        filters = ["prefix:10.2139", "type:posted-content",
                   f"from-posted-date:{begin}", f"until-posted-date:{end}"]
        years[str(year)] = request(filters, rows=0)["total-results"]
    if not years or sum(years.values()) <= 0:
        raise ValueError("No SSRN works returned by Crossref")
    return years


def read_cache(path):
    return json.loads(gzip.decompress(path.read_bytes())) if path.exists() else None


def load(path):
    payload = read_cache(path)
    if payload is None:
        return None, None
    return date.fromisoformat(payload["through"]), payload["records"]


def save(path, through, records, *, start=None):
    payload = {"through": through.isoformat(), "records": records}
    if start:
        payload["start"] = start.isoformat()
    data = json.dumps(payload, separators=(",", ":"), sort_keys=True).encode()
    write_bytes(path, gzip.compress(data, mtime=0))


def update(source, through, path):
    stored = read_cache(path)
    prior_day = date.fromisoformat(stored["through"]) if stored else None
    prior_records = stored["records"] if stored else None
    if prior_day == through:
        return
    if prior_day and prior_day > through:
        raise ValueError(f"{source} already contains data past {through}")
    if source == "ssrn":
        records = ssrn_years(through, prior_day, prior_records)
        start = None
    else:
        earliest = date(FIRST_YEAR[source], 1, 1)
        if prior_day is None:
            months = SEED_MONTHS.get(source)
            start = max(earliest, add_months(through.replace(day=1), -months)) if months else earliest
            records = bootstrap(source, start, through, path.parent)
        else:
            start = date.fromisoformat(stored.get("start", earliest.isoformat()))
            records = harvest(source, through, prior_records, from_posted=start,
                              from_index=prior_day - timedelta(days=5))
            if start > earliest:
                older = max(earliest, add_months(start, -3))
                records = harvest(source, start - timedelta(days=1), records, from_posted=older)
                start = older
    if not records:
        raise ValueError(f"No usable posting dates for {source}")
    save(path, through, records, start=start)


if __name__ == "__main__":
    import argparse
    from datetime import UTC, datetime

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--through", type=date.fromisoformat, default=datetime.now(UTC).date() - timedelta(days=1))
    parser.add_argument("--cache", type=Path, default=Path("data/servers"))
    parser.add_argument("sources", nargs="*", default=["ssrn", *PREFIXES])
    args = parser.parse_args()
    for source in args.sources:
        update(source, args.through, args.cache / f"{source}.json.gz")
