"""Cohort counts, complete follow-up rates, and right-censored survival."""

from bisect import bisect_right
from calendar import monthrange
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from datetime import date
from statistics import median

from .reports import category_key

WINDOWS = (12, 24, 36)
MONTH_DAYS = 365.2425 / 12


def month_end(day):
    return day.replace(day=monthrange(day.year, day.month)[1])


def add_months(day, months):
    years, month = divmod(day.month - 1 + months, 12)
    year = day.year + years
    month += 1
    return date(year, month, min(day.day, monthrange(year, month)[1]))


@dataclass
class Cohort:
    end: date
    total: int
    linked: int
    events: list = field(default_factory=list)

    def fixed(self, months, through):
        if add_months(self.end, months) > through:
            return 0, 0
        count = sum(publication <= add_months(posted, months) for posted, publication in self.events)
        return count, self.total


def dedup_links(rows, inception, through):
    """Keep one link per preprint and prefer the earliest usable journal date."""
    by_doi = {}
    for preprint, publication, posted, published, category in rows:
        if not preprint or not publication or not posted:
            continue
        first = date.fromisoformat(posted)
        journal = date.fromisoformat(published) if published else None
        if not inception <= first <= through or (journal and journal > through):
            continue
        valid = journal is not None and journal >= first
        rank = (not valid, journal or date.max, first, publication, category)
        if preprint not in by_doi or rank < by_doi[preprint][0]:
            by_doi[preprint] = (rank, first, journal if valid else None, category_key(category))
    return [row[1:] for row in by_doi.values()]


def fixed_rates(cohorts, through):
    rates = []
    for months in WINDOWS:
        hits = eligible = 0
        for cohort in cohorts:
            published, followed = cohort.fixed(months, through)
            hits += published
            eligible += followed
        rates.append([hits, eligible])
    return rates


def survival(cohorts, through):
    """Truncate every record in a cohort at the guaranteed common follow-up."""
    events = Counter()
    censored = Counter()
    for cohort in cohorts:
        cutoff = (through - cohort.end).days
        observed = [(published - posted).days for posted, published in cohort.events
                    if (published - posted).days <= cutoff]
        events.update(observed)
        censored[cutoff] += cohort.total - len(observed)

    risk = sum(cohort.total for cohort in cohorts)
    probability = 1.0
    steps = []
    median_day = None
    for day in sorted(events.keys() | censored.keys()):
        if risk == 0:
            break
        probability *= 1 - events[day] / risk
        if median_day is None and probability <= 0.5:
            median_day = day
        steps.append((day, round(probability, 6), risk))
        risk -= events[day] + censored[day]
    days = [step[0] for step in steps]
    points = []
    for month in range(61):
        day = int(month * MONTH_DAYS)
        if not days or day > days[-1]:
            break
        i = bisect_right(days, day) - 1
        p = steps[i][1] if i >= 0 else 1
        remaining = steps[i][2] - events[days[i]] - censored[days[i]] if i >= 0 else sum(c.total for c in cohorts)
        points.append([month, p, remaining])
    return points, median_day


def describe(cohorts, through):
    years = defaultdict(list)
    for cohort in cohorts:
        years[cohort.end.year].append(cohort)
    annual = []
    for year, groups in sorted(years.items()):
        rates = fixed_rates(groups, through)
        for i, months in enumerate(WINDOWS):
            if add_months(date(year, 12, 31), months) > through:
                rates[i] = [0, 0]
        annual.append([year, sum(group.total for group in groups), sum(group.linked for group in groups), rates])

    observed = [(pub - posted).days for cohort in cohorts for posted, pub in cohort.events]
    bands = Counter(bisect_right([6 * MONTH_DAYS, 12 * MONTH_DAYS, 24 * MONTH_DAYS, 36 * MONTH_DAYS], days)
                    for days in observed)
    curve, survival_median = survival(cohorts, through)
    return {
        "years": annual,
        "total": sum(cohort.total for cohort in cohorts),
        "linked": sum(cohort.linked for cohort in cohorts),
        "rates": fixed_rates(cohorts, through),
        "delay_median": median(observed) if observed else None,
        "delay_count": len(observed),
        "delays": [bands[i] for i in range(5)],
        "survival": curve,
        "survival_median": survival_median,
    }


def server_cohorts(monthly, raw_links, links, through):
    events = defaultdict(list)
    for posted, published, _ in links:
        if published:
            events[posted.replace(day=1)].append((posted, published))
    groups = [Cohort(min(month_end(month), through), total, raw_links[month], events[month])
              for month, total in sorted(monthly.items())]
    if any(len(group.events) > group.total for group in groups):
        raise ValueError("Publication feed contains more dated matches than new papers in a posting month")
    return groups


def field_cohorts(category_report, monthly, links, through):
    """Use source annual category counts and their corresponding dated records."""
    report, labels = category_report
    totals = Counter()
    for month, count in monthly.items():
        totals[month.year] += count
    raw_or_timed = defaultdict(list)
    for posted, published, category in links:
        raw_or_timed[(posted.year, category)].append((posted, published))

    categories = defaultdict(list)
    for year, count in sorted(totals.items()):
        fields = report.get(year)
        if fields is None:
            if year == through.year:
                continue
            raise ValueError(f"Missing field totals for {year}")
        if (year == through.year and sum(fields.values()) != count) or sum(fields.values()) > count:
            # The current category table can advance while the daily snapshot is being read.
            continue
        end = min(date(year, 12, 31), through)
        for key, total in fields.items():
            records = raw_or_timed[(year, key)]
            categories[key].append(Cohort(end, total, len(records),
                                          [(posted, published) for posted, published in records if published]))
    result = {}
    for key, groups in categories.items():
        # Suppress rates for a field whose report and publication feed disagree on its membership.
        compatible = all(group.linked <= group.total for group in groups)
        result[key] = (labels[key], groups, compatible)
    return result
