from datetime import date
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from tracker.crossref_sources import canonical_doi, harvest, posting_date, read_cache, save, update
from tracker.extended import volume_scope
from tracker.native_sources import eartharxiv_page


class ExtendedSourceTests(unittest.TestCase):
    def test_normalizes_three_registered_version_formats(self):
        for suffix in (".v3", "/v3", "_v3", "-v3"):
            self.assertEqual(canonical_doi("10.1234/paper" + suffix), ("10.1234/paper", 3))
        self.assertEqual(canonical_doi("10.1234/paper"), ("10.1234/paper", 1))

    def test_year_only_metadata_does_not_create_a_month(self):
        self.assertEqual(posting_date({"posted": {"date-parts": [[2024, None, None]]}}), "2024")
        scope = volume_scope("chemrxiv", {"a": [1, "2024"], "b": [1, "2024-03-01"]}, date(2024, 3, 31))
        self.assertEqual(scope["years"], [[2024, 2]])
        self.assertEqual(scope["monthly"], [["2024-03", 1]])

    def test_crossref_skips_revisions_and_preserves_the_first_posting(self):
        works = [
            {"DOI": "10.20944/preprints1234.v2", "posted": {"date-parts": [[2025, 2, 21]]}},
            {"DOI": "10.20944/preprints1234.v1", "posted": {"date-parts": [[2025, 2, 12]]}},
        ]
        with patch("tracker.crossref_sources.request", return_value={"total-results": 2, "items": works}):
            result = harvest("preprints-org", date(2025, 2, 28))
        self.assertEqual(result, {"10.20944/preprints1234": (1, "2025-02-12")})

    def test_chemrxiv_accepts_legacy_and_current_doi_prefixes(self):
        works = [
            {"DOI": "10.26434/chemrxiv-2025-test1", "posted": {"date-parts": [[2025, 11, 21]]}},
            {"DOI": "10.26434/chemrxiv.12345/v1", "posted": {"date-parts": [[2026, 2, 12]]}},
        ]
        with patch("tracker.crossref_sources.request", return_value={"total-results": 2, "items": works}):
            result = harvest("chemrxiv", date(2026, 2, 28))
        self.assertEqual(len(result), 2)

    def test_truncated_cursor_fails_instead_of_publishing_partial_history(self):
        work = {"DOI": "10.20944/preprints1234.v1", "posted": {"date-parts": [[2025, 2, 12]]}}
        pages = [{"total-results": 2, "items": [work], "next-cursor": "more"},
                 {"total-results": 2, "items": []}]
        with patch("tracker.crossref_sources.request", side_effect=pages):
            with self.assertRaisesRegex(ValueError, "only returned 1 of 2"):
                harvest("preprints-org", date(2025, 2, 28))

    def test_stale_registry_counts_are_not_extended_with_zeros(self):
        scope = volume_scope("techrxiv", {"a": [1, "2025-01-03"], "b": [1, "2025-03-20"]}, date(2026, 1, 1))
        self.assertEqual(scope["through"], "2025-03-20")
        self.assertEqual(scope["monthly"], [["2025-01", 1], ["2025-02", 0], ["2025-03", 1]])

    def test_refresh_scans_new_records_and_extends_the_seeded_history(self):
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "research-square.json.gz"
            seed = {"recent": (1, "2026-06-01")}
            save(path, date(2026, 12, 1), seed, start=date(2026, 6, 1))
            new = {**seed, "new": (1, "2026-12-02")}
            merged = {**new, "older": (1, "2026-03-01")}
            with patch("tracker.crossref_sources.harvest", side_effect=[new, merged]) as read:
                update("research-square", date(2026, 12, 2), path)
            self.assertEqual(read.call_args_list[0].kwargs["from_posted"], date(2026, 6, 1))
            self.assertEqual(read.call_args_list[1].kwargs["from_posted"], date(2026, 3, 1))
            self.assertEqual(read_cache(path)["start"], "2026-03-01")
            self.assertEqual(set(read_cache(path)["records"]), {"recent", "new", "older"})

    def test_eartharxiv_repair_preserves_posting_dates(self):
        raw = (b'<preprint xmlns:dc="http://purl.org/dc/elements/1.1/">'
               b'<dc:description>R & D</dc:description><dc:date>2025-09-10</dc:date></preprint>')
        self.assertEqual(eartharxiv_page(raw).findtext("{*}date"), "2025-09-10")


if __name__ == "__main__":
    unittest.main()
