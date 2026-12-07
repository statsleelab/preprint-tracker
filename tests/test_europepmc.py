from datetime import date
import json
import unittest
import unittest.mock
from urllib.parse import unquote

from tracker.europepmc import link_counts, validate


class EuropePmcTests(unittest.TestCase):
    def test_counts_cohorts_and_published_versions_through_the_cutoff(self):
        queries = []

        def request(path, root):
            query = unquote(path.split("query=")[1])
            queries.append(query)
            year = int(query.split("FIRST_PDATE:[")[1][:4])
            total = {2016: 0, 2017: 40, 2018: 100}[year]
            return json.dumps({"hitCount": total // 4 if "HAS_PUBLISHED_VERSION:y" in query else total}).encode()

        with unittest.mock.patch.dict("tracker.europepmc.SERVERS", {"psyarxiv": ("PsyArXiv", 2016)}):
            rows = link_counts("psyarxiv", date(2018, 3, 5), request)
        self.assertEqual(rows, [[2017, 40, 10], [2018, 100, 25]])
        self.assertIn('PUBLISHER:"PsyArXiv"', queries[0])
        self.assertTrue(queries[-1].startswith('SRC:PPR AND PUBLISHER:"PsyArXiv" AND FIRST_PDATE:[2018-01-01 TO 2018-03-05]'))
        # A year without preprints is not asked for its published versions.
        self.assertEqual(len(queries), 5)

    def test_validation_rejects_more_links_than_preprints_and_gaps(self):
        scope = {"id": "psyarxiv", "label": "PsyArXiv", "through": "2025-12-31", "years": [[2024, 10, 4], [2025, 12, 3]]}
        snapshot = {"schema": 1, "through": "2025-12-31", "scopes": [scope]}
        validate(snapshot)
        for years in ([[2024, 10, 11]], [[2023, 5, 1], [2025, 5, 1]]):
            with self.assertRaises(ValueError):
                validate({**snapshot, "scopes": [{**scope, "years": years}]})


if __name__ == "__main__":
    unittest.main()
