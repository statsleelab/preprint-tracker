"""Refresh dated links, validate the source reports, and write the dashboard snapshot."""

import argparse
import gzip
import json
from collections import Counter
from datetime import UTC, date, datetime, timedelta
from itertools import chain
from pathlib import Path
from tempfile import TemporaryDirectory

from .analysis import describe, dedup_links, field_cohorts, server_cohorts
from .api import DAY, START, cache_path, calendar_months, get, harvest, read_window, write_bytes
from .reports import category_counts, linked_counts, monthly_counts
from .validate import validate

SERVERS = {"biorxiv": "bioRxiv", "medrxiv": "medRxiv"}


def window_id(job):
    endpoint, server, start, end = job
    return f"{endpoint}/{server}/{start}_{end}"


def jobs_for(cache, as_of, audit_months, scans, previous):
    publications = []
    details = []
    refresh = set()
    current_month = as_of.replace(day=1)
    for server, inception in START.items():
        windows = [("pubs", server, start, end) for start, end in calendar_months(inception, as_of)]
        publications.extend(windows)
        recent = as_of - timedelta(days=45)
        historical = []
        for job in windows:
            if not cache_path(cache, job).exists() or job[3] >= recent:
                refresh.add(job)
            else:
                historical.append(job)
        historical.sort(key=lambda job: (scans.get(window_id(job), ""), job[2]))
        refresh.update(historical[:audit_months])

        start = min(current_month, previous + DAY) if previous else current_month
        days = (start + timedelta(days=i) for i in range((as_of - start).days + 1))
        for day in days:
            job = ("details", server, day, day)
            if day >= current_month:
                details.append(job)
            if not cache_path(cache, job).exists() or (previous and day > previous - 2 * DAY):
                refresh.add(job)

    return publications, details, sorted(refresh, key=lambda job: (job[2], job[0], job[1]), reverse=True)


def as_json(payload):
    return (json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n").encode()


def scope(identifier, label, server, monthly, groups, as_of, compatible=True):
    return {
        "id": identifier,
        "label": label,
        "server": server,
        "through": str(max((cohort.end for cohort in groups), default=as_of)),
        "monthly": [[str(month)[:7], count] for month, count in sorted(monthly.items())] if monthly else None,
        "publication_available": compatible,
        **(describe(groups, as_of) if compatible else {
            "total": sum(cohort.total for cohort in groups),
            "years": [[group.end.year, group.total, None, [[0, 0]] * 3] for group in groups],
        }),
    }


def build_snapshot(as_of, read, pub_jobs, detail_jobs, read_report, updated_at):
    all_groups = []
    combined = Counter()
    scopes = []
    for server, label in SERVERS.items():
        current = list(chain.from_iterable(read(job) for job in detail_jobs if job[1] == server))
        monthly = monthly_counts(server, as_of, current, read_report)
        raw_links = linked_counts(server, monthly, as_of, current, read_report)
        rows = chain.from_iterable(read(job) for job in pub_jobs if job[1] == server)
        links = dedup_links(rows, START[server], as_of)
        groups = server_cohorts(monthly, raw_links, links, as_of)
        all_groups.extend(groups)
        combined.update(monthly)
        scopes.append(scope(server, label, server, monthly, groups, as_of))
        fields = field_cohorts(category_counts(server, read_report), monthly, links, as_of)
        scopes.extend(
            scope(f"{server}/{key}", field_label, server, None, groups, as_of, compatible)
            for key, (field_label, groups, compatible) in sorted(fields.items(), key=lambda item: item[1][0])
        )
    return {
        "schema": 1,
        "updated_at": updated_at,
        "through": str(as_of),
        "scopes": [scope("all", "All servers", None, combined, all_groups, as_of), *scopes],
    }


def refresh(cache, output, state, as_of, audit_months, workers):
    saved = json.loads(state.read_bytes()) if state.exists() else {}
    scans = saved.get("publication_scans", {})
    previous = date.fromisoformat(saved["through"]) if saved else None
    if previous and previous > as_of:
        raise ValueError("Use a separate cache and state file to build an older snapshot.")
    publications, details, pending = jobs_for(cache, as_of, audit_months, scans, previous)
    print(f"Refreshing {len(pending)} API windows through {as_of}", flush=True)
    reports = {}

    def read_report(path):
        source = get(path)
        reports[path] = source.decode()
        return source

    # Publish a snapshot only after every requested window and aggregate validates.
    with TemporaryDirectory(prefix="preprint-tracker-") as directory:
        stage = Path(directory)
        if harvest(stage, pending, workers):
            raise RuntimeError("At least one API window failed. The previous snapshot is intact.")

        def read(job):
            root = stage if cache_path(stage, job).exists() else cache
            return read_window(root, job)

        updated_at = datetime.now(UTC).isoformat(timespec="seconds")
        snapshot = build_snapshot(as_of, read, publications, details, read_report, updated_at)
        validate(snapshot)
        for job in pending:
            target = cache_path(cache, job)
            write_bytes(target, cache_path(stage, job).read_bytes())

    for job in pending:
        if job[0] == "pubs":
            scans[window_id(job)] = str(as_of)
    keep = {cache_path(cache, job) for job in publications}
    for path in cache.glob("pubs/*/*.json.gz"):
        if path not in keep:
            path.unlink()
    scans = {window_id(job): scans.get(window_id(job), str(as_of)) for job in publications}
    write_bytes(cache / "reports.json.gz", gzip.compress(as_json(reports), mtime=0))
    write_bytes(state, as_json({"through": str(as_of), "updated_at": updated_at, "publication_scans": scans}))
    write_bytes(output, as_json(snapshot))
    print(f"Wrote {output} with {snapshot['scopes'][0]['total']:,} preprints", flush=True)


def rebuild(cache, output, state):
    saved = json.loads(state.read_bytes())
    reports = json.loads(gzip.decompress((cache / "reports.json.gz").read_bytes()))
    as_of = date.fromisoformat(saved["through"])
    publications, details, _ = jobs_for(cache, as_of, 0, {}, as_of)
    snapshot = build_snapshot(
        as_of, lambda job: read_window(cache, job), publications, details,
        lambda path: reports[path].encode(), saved["updated_at"],
    )
    validate(snapshot)
    write_bytes(output, as_json(snapshot))
    print(f"Rebuilt {output} from cached sources")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--as-of", type=date.fromisoformat)
    parser.add_argument("--offline", action="store_true", help="Rebuild from the last successful cached refresh")
    parser.add_argument("--cache", type=Path, default=Path("data/cache"))
    parser.add_argument("--state", type=Path, default=Path("data/refresh.json"))
    parser.add_argument("--output", type=Path, default=Path("docs/data.json"))
    parser.add_argument("--workers", type=int, default=8)
    parser.add_argument("--audit-months", type=int, default=3, help="Old publication months to recheck per server")
    args = parser.parse_args()
    if args.offline:
        if args.as_of:
            parser.error("--offline uses the cutoff stored in the state file.")
        rebuild(args.cache, args.output, args.state)
        raise SystemExit(0)
    if not 1 <= args.workers <= 12 or args.audit_months < 0:
        parser.error("Use 1–12 workers and a nonnegative audit count.")
    as_of = args.as_of or datetime.now(UTC).date() - DAY
    if not max(START.values()) <= as_of < datetime.now(UTC).date():
        parser.error("Set --as-of to a completed UTC day after both servers launched.")
    refresh(args.cache, args.output, args.state, as_of, args.audit_months, args.workers)
