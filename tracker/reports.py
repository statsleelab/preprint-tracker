"""Read first-posting counts and source categories from the Rxiv reports."""

import json
import re
from datetime import date, datetime
from html.parser import HTMLParser

from .api import START, calendar_months, get


class TableRows(HTMLParser):
    def __init__(self, document):
        super().__init__()
        self.rows = []
        self.row = None
        self.cell = None
        self.feed(document)

    def handle_starttag(self, tag, attrs):
        if tag == "tr":
            self.row = []
        if tag in ("th", "td") and self.row is not None:
            self.cell = []

    def handle_data(self, data):
        if self.cell is not None:
            self.cell.append(data)

    def handle_endtag(self, tag):
        if tag in ("th", "td") and self.cell is not None:
            self.row.append("".join(self.cell).strip())
            self.cell = None
        if tag == "tr" and self.row is not None:
            self.rows.append(self.row)
            self.row = None


def number(text):
    return int(text.replace(",", ""))


def category_key(value):
    return " ".join(re.findall(r"[a-z0-9]+", value.lower().replace("&", " and ")))


def monthly_counts(server, as_of, current, request=get):
    if server == "biorxiv":
        report = json.loads(request("/sum/m"))
        if report["messages"]["status"] != "ok":
            raise ValueError("bioRxiv monthly report is unavailable")
        rows = [
            (date.fromisoformat(row["month"] + "-01"), row["new_papers"], row["new_papers_cumulative"])
            for row in report["bioRxiv content statistics"]
        ]
    else:
        report = TableRows(request("/reporting/medrxiv/content_summary").decode()).rows
        if not any(row[:3] == ["Month", "New Papers", "New Papers Cumulative"] for row in report):
            raise ValueError("medRxiv monthly report header has changed")
        rows = [
            (datetime.strptime(row[0], "%b, %Y").date(), number(row[1]), number(row[2]))
            for row in report if len(row) == 7 and re.fullmatch(r"[A-Za-z]{3}, \d{4}", row[0])
        ]

    if not rows:
        raise ValueError(f"{server}: empty monthly report")
    start = START[server]
    if server == "medrxiv" and rows[0][0] == date(2019, 7, 1):
        # The HTML report omits June 2019 but its cumulative count includes it.
        first_month_total = rows[0][2] - rows[0][1]
        rows.insert(0, (start, first_month_total, first_month_total))

    expected_months = {start for start, end in calendar_months(start, as_of)}
    result = {}
    running = 0
    for month, count, cumulative in sorted(rows):
        if month not in expected_months or month == as_of.replace(day=1):
            continue
        if count < 0 or month in result or count + running != cumulative:
            raise ValueError(f"{server}: inconsistent count for {month}")
        result[month] = count
        running = cumulative

    month = as_of.replace(day=1)
    result[month] = len({row[0] for row in current if row[2] == 1})
    if result.keys() != expected_months:
        raise ValueError(f"{server}: missing monthly counts {expected_months - result.keys()}")
    return result


def category_counts(server, request=get):
    rows = TableRows(request(f"/reporting/{server}/category_summary").decode()).rows
    years = {}
    labels = {}
    cohort = None
    for row in rows:
        if len(row) == 1 and (match := re.fullmatch(r"(\d{4}) Category Shares", row[0])):
            cohort = int(match[1])
            if cohort in years:
                raise ValueError(f"{server}: duplicate category year {cohort}")
            years[cohort] = {}
        if len(row) == 3 and cohort and re.fullmatch(r"[\d,]+", row[1]):
            key = category_key(row[0])
            if key in years[cohort]:
                raise ValueError(f"{server}: duplicate category {key!r} in {cohort}")
            years[cohort][key] = number(row[1])
            labels[key] = row[0]
    if not years or not all(years.values()):
        raise ValueError(f"{server}: incomplete category report")
    return years, labels


def linked_counts(server, monthly, as_of, current, request=get):
    """Source-known linkage by preprint posting month, including undated links."""
    rows = TableRows(request(f"/reporting/{server}/publication_summary").decode()).rows
    if not any(row[:3] == ["Month", "Papers Published", "Cumulative Papers Published"] for row in rows):
        raise ValueError(f"{server}: publication summary header has changed")
    counted = {}
    cumulative = 0
    month_in_progress = as_of.replace(day=1)
    for row in rows:
        if len(row) != 5 or not re.fullmatch(r"[A-Za-z]{3}, \d{4}", row[0]):
            continue
        month = datetime.strptime(row[0], "%b, %Y").date()
        if month >= month_in_progress:
            continue
        count = number(row[1])
        cumulative += count
        if month not in monthly or month in counted or count > monthly[month] or cumulative != number(row[2]):
            raise ValueError(f"{server}: inconsistent publication report at {month}")
        counted[month] = count
    if not counted:
        raise ValueError(f"{server}: empty publication summary")
    new_dois = {row[0] for row in current if row[2] == 1}
    new_links = {row[0] for row in current if row[4] and row[0] in new_dois}
    return {month: len(new_links) if month == month_in_progress else counted.get(month, 0)
            for month in monthly}
