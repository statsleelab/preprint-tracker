"""Collect arXiv's submission series and EarthArXiv's posting metadata."""

import csv
import re
from datetime import date, timedelta
from urllib.parse import urlencode
from xml.etree import ElementTree

from .analysis import month_end
from .api import get


ARXIV_REPORT = "https://export.arxiv.org/stats/get_monthly_submissions"
EARTHARXIV_FEED = "https://eartharxiv.org/api/oai/"


def eartharxiv_page(payload):
    # Some records have malformed XML inside optional free text. The feed's
    # posting dates and OAI identifiers are unaffected by those fields.
    try:
        return ElementTree.fromstring(payload)
    except ElementTree.ParseError:
        free_text = rb"<dc:(title|creator|description|subject|publisher|contributor|rights|relation|identifier)\b[^>]*>.*?</dc:\1>"
        cleaned = re.sub(free_text, b"", payload, flags=re.S)
        try:
            return ElementTree.fromstring(cleaned)
        except ElementTree.ParseError as error:
            raise ValueError("EarthArXiv returned malformed OAI-PMH metadata") from error


def arxiv_counts(through):
    report = get("/stats/get_monthly_submissions", root="https://export.arxiv.org")
    rows = csv.DictReader(report.decode("utf-8").splitlines())
    counts = {}
    for row in rows:
        key = row["month"][:7]
        start = date.fromisoformat(key + "-01")
        if month_end(start) <= through:
            count = int(row["submissions"])
            if key in counts or count <= 0:
                raise ValueError(f"Invalid arXiv submission total for {key}")
            counts[key] = count
    if not counts or min(counts) != "1991-07":
        raise ValueError("arXiv report is missing its historical monthly series")
    return counts


def eartharxiv_postings(through, previous=None, stored=None):
    records = dict(stored or {})
    params = {"verb": "ListRecords", "metadataPrefix": "oai_dc"}
    if previous:
        params["from"] = f"{previous - timedelta(days=5)}T00:00:00Z"
    tokens = set()
    seen = set()
    expected = None
    while True:
        payload = get("/api/oai/?" + urlencode(params), root="https://eartharxiv.org")
        root = eartharxiv_page(payload)
        error = root.find("{*}error")
        if error is not None:
            if error.get("code") == "noRecordsMatch" and previous and not tokens:
                break
            raise ValueError(f"EarthArXiv OAI-PMH error: {error.get('code')}")
        page = root.find("{*}ListRecords")
        if page is None:
            raise ValueError("EarthArXiv did not return a records page")
        for record in page.findall("{*}record"):
            header = record.find("{*}header")
            identifier = header.findtext("{*}identifier")
            if not identifier:
                raise ValueError("EarthArXiv returned an unidentified record")
            seen.add(identifier)
            if header.get("status") == "deleted":
                records.pop(identifier, None)
                continue
            posted = record.findtext("{*}metadata/{*}dc/{*}date")
            if posted is None:
                raise ValueError(f"EarthArXiv is missing a posting date for {identifier}")
            posting = date.fromisoformat(posted[:10])
            if posting <= through:
                records[identifier] = posting.isoformat()
        continuation = page.find("{*}resumptionToken")
        token = continuation.text if continuation is not None else None
        if continuation is not None and continuation.get("completeListSize"):
            expected = int(continuation.get("completeListSize"))
        if not token:
            if expected and len(seen) < expected:
                raise ValueError(f"EarthArXiv returned {len(seen):,} of {expected:,} records")
            break
        if token in tokens:
            raise ValueError("EarthArXiv repeated a pagination token")
        tokens.add(token)
        params = {"verb": "ListRecords", "resumptionToken": token}
    if not records:
        raise ValueError("EarthArXiv returned no posting dates")
    return records


if __name__ == "__main__":
    import argparse
    from datetime import UTC, datetime
    from pathlib import Path

    from .crossref_sources import load, save

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--through", type=date.fromisoformat, default=datetime.now(UTC).date() - timedelta(days=1))
    parser.add_argument("--cache", type=Path, default=Path("data/servers"))
    args = parser.parse_args()
    save(args.cache / "arxiv.json.gz", args.through, arxiv_counts(args.through))
    path = args.cache / "eartharxiv.json.gz"
    previous, stored = load(path)
    save(path, args.through, eartharxiv_postings(args.through, previous, stored))
    print("Cached arXiv and EarthArXiv", flush=True)
