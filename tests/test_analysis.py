from datetime import date
import unittest

from tracker.analysis import Cohort, add_months, dedup_links, describe, fixed_rates, survival


class PublicationAnalysisTests(unittest.TestCase):
    def test_complete_follow_up_uses_calendar_anniversary(self):
        self.assertEqual(add_months(date(2020, 2, 29), 12), date(2021, 2, 28))
        cohort = Cohort(date(2020, 2, 29), 3, 2, [
            (date(2020, 2, 29), date(2021, 2, 28)),
            (date(2020, 2, 29), date(2021, 3, 1)),
        ])
        self.assertEqual(fixed_rates([cohort], date(2021, 2, 27)), [[0, 0], [0, 0], [0, 0]])
        self.assertEqual(fixed_rates([cohort], date(2021, 2, 28)), [[1, 3], [0, 0], [0, 0]])
        self.assertEqual(describe([cohort], date(2021, 2, 28))["years"][0][3][0], [0, 0])

    def test_survival_truncates_events_beyond_guaranteed_observation(self):
        through = date(2021, 4, 15)
        early = Cohort(date(2021, 1, 31), 2, 1, [(date(2021, 1, 1), date(2021, 3, 3))])
        recent = Cohort(date(2021, 3, 31), 2, 1, [(date(2021, 3, 1), date(2021, 3, 21))])
        curve, midpoint = survival([early, recent], through)
        self.assertEqual(curve[:3], [[0, 1, 4], [1, 1, 2], [2, 1, 2]])
        self.assertEqual(midpoint, 61)

    def test_same_day_events_are_processed_before_censoring(self):
        through = date(2021, 1, 31)
        cohort = Cohort(through, 2, 1, [(through, through)])
        self.assertEqual(survival([cohort], through), ([[0, 0.5, 0]], 0))

    def test_dedup_uses_earliest_event_at_or_after_posting(self):
        rows = [
            ["doi", "pub1", "2020-02-01", "2020-01-02", "cell biology"],
            ["doi", "pub2", "2020-02-01", "2021-01-01", "cell biology"],
            ["doi", "pub3", "2020-02-01", "2020-09-01", "cell biology"],
            ["doi2", "pub4", "2020-02-01", None, "evolutionary biology"],
        ]
        actual = dedup_links(rows, date(2013, 11, 1), date(2026, 12, 1))
        self.assertEqual(actual, [
            (date(2020, 2, 1), date(2020, 9, 1), "cell biology"),
            (date(2020, 2, 1), None, "evolutionary biology"),
        ])


if __name__ == "__main__":
    unittest.main()
