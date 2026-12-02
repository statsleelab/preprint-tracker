"""Fetch and validate compact date-range snapshots from the public Rxiv APIs."""

import gzip
import json
import re
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date, timedelta
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

BASE = "https://api.biorxiv.org"
START = {"biorxiv": date(2013, 11, 1), "medrxiv": date(2019, 6, 1)}
DOI = re.compile(r"10\.\d{4,9}/\S+", re.IGNORECASE)
DAY = timedelta(days=1)


def get(path, *, root=BASE):
    uri = root + path
    for attempt in range(5):
        try:
            request = Request(uri, headers={
                "User-Agent": "PreprintTracker/1.0 (+https://github.com/statsleelab/preprint-tracker)",
                "Accept-Encoding": "gzip",
            })
            with urlopen(request, timeout=45) as response:
                body = response.read()
                return gzip.decompress(body) if response.headers.get("Content-Encoding") == "gzip" else body
        except (HTTPError, URLError, OSError) as error:
            if isinstance(error, HTTPError) and error.code < 500 and error.code not in (408, 429):
                raise
            if attempt == 4:
                raise RuntimeError(f"Could not fetch {uri}: {error}") from error
            retry = error.headers.get("Retry-After", "") if isinstance(error, HTTPError) else ""
            time.sleep(max(2 ** attempt, min(int(retry), 90) if retry.isdecimal() else 0))


def doi(value):
    value = str(value or "").strip().lower().removeprefix("https://doi.org/")
    return value if DOI.fullmatch(value) else None


def iso_date(value):
    try:
        return str(date.fromisoformat(str(value or "").strip()))
    except ValueError:
        return None


def calendar_months(start, end):
    month = start.replace(day=1)
    while month <= end:
        following = (month.replace(day=28) + timedelta(days=4)).replace(day=1)
        yield max(start, month), min(end, following - DAY)
        month = following


def fetch_window(job):
    endpoint, server, start, end = job
    detail = endpoint == "details"
    records = []
    cursor = 0
    expected = None
    for attempt in range(2):
        try:
            while True:
                path = f"/{endpoint}/{server}/{start}/{end}/{cursor}"
                payload = json.loads(get(path))
                message, page = payload["messages"][0], payload["collection"]
                status = message["status"]
                if status != "ok":
                    empty = status == "no posts found" if detail else status.startswith("no articles found for ")
                    if cursor == 0 and empty and page == []:
                        return []
                    raise ValueError(f"{path}: unexpected API status {status!r}")
                total = int(message["total"])
                if expected is None:
                    expected = total
                    expected_new = int(message["count_new_papers"]) if detail else None
                if (expected != total or int(message["cursor"]) != cursor
                        or int(message["count"]) != len(page)
                        or cursor + len(page) > total or (not page and cursor < total)):
                    raise ValueError(f"{path}: inconsistent pagination")
                for row in page:
                    if detail:
                        preprint = doi(row["doi"])
                        posted = date.fromisoformat(row["date"])
                        indexed_server = row["server"]
                        if preprint is None or indexed_server.lower() != server or not start <= posted <= end:
                            raise ValueError(f"{path}: mismatched preprint record")
                        records.append([preprint, str(posted), int(row["version"]),
                                        row["category"].strip().lower(), doi(row["published"])])
                    else:
                        preprint = doi(row.get("preprint_doi") or row.get("biorxiv_doi"))
                        published = doi(row["published_doi"])
                        journal_date = iso_date(row.get("published_date"))
                        posted = iso_date(row.get("preprint_date"))
                        if journal_date and not start <= date.fromisoformat(journal_date) <= end:
                            raise ValueError(f"{path}: journal date outside the requested range")
                        records.append([preprint, published, posted, journal_date,
                                        (row.get("preprint_category") or "").strip().lower()])
                cursor += len(page)
                if cursor == total:
                    if detail and len({row[0] for row in records if row[2] == 1}) != expected_new:
                        raise ValueError(f"{path}: first-version count disagrees with the API")
                    return records
        except (KeyError, TypeError, ValueError) as error:
            if attempt:
                raise RuntimeError(f"Invalid data in {endpoint}/{server}/{start}/{end}: {error}") from error
            records.clear()
            cursor = 0
            expected = None
            time.sleep(2)


def cache_path(root, job):
    endpoint, server, start, end = job
    return root / endpoint / server / f"{start}_{end}.json.gz"


def write_bytes(path, contents):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + ".tmp")
    temporary.write_bytes(contents)
    temporary.replace(path)


def save_window(root, job):
    records = fetch_window(job)
    packed = json.dumps(records, ensure_ascii=False, separators=(",", ":")).encode()
    write_bytes(cache_path(root, job), gzip.compress(packed, mtime=0))
    return len(records)


def read_window(root, job):
    return json.loads(gzip.decompress(cache_path(root, job).read_bytes()))


def harvest(root, jobs, workers):
    with ThreadPoolExecutor(max_workers=workers) as pool:
        futures = {pool.submit(save_window, root, job): job for job in jobs}
        failures = []
        for future in as_completed(futures):
            job = futures[future]
            try:
                future.result()
            except Exception as error:
                print(f"Failed {job}: {error}", flush=True)
                failures.append(job)
        return failures


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("endpoint", choices=("details", "pubs"))
    parser.add_argument("--from-date", type=date.fromisoformat)
    parser.add_argument("--through", required=True, type=date.fromisoformat)
    parser.add_argument("--cache", type=Path, default=Path("data/cache"))
    parser.add_argument("--workers", type=int, default=8)
    args = parser.parse_args()
    jobs = [
        (args.endpoint, server, start, end)
        for server, inception in START.items()
        for start, end in calendar_months(max(inception, args.from_date or inception), args.through)
    ]
    missing = [job for job in jobs if not cache_path(args.cache, job).exists()]
    print(f"Fetching {len(missing)} missing windows", flush=True)
    if harvest(args.cache, missing, args.workers):
        raise SystemExit(1)
