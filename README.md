# Preprint Tracker

[![Refresh and publish dashboard](https://github.com/statsleelab/preprint-tracker/actions/workflows/dashboard.yml/badge.svg)](https://github.com/statsleelab/preprint-tracker/actions/workflows/dashboard.yml)

**[statsleelab.github.io/preprint-tracker](https://statsleelab.github.io/preprint-tracker/)**

Preprint Tracker is a dashboard of preprint posting trends across 11 servers, and of how long bioRxiv and medRxiv preprints take to reach a journal. The data refreshes every day from public sources.

[![Preprint Tracker: preprint trends, from posting to publication](docs/og.png)](https://statsleelab.github.io/preprint-tracker/)

## What it shows

- **Posting volume** by year and month, and cumulatively, for bioRxiv, medRxiv, arXiv, SSRN, Research Square, ChemRxiv, PsyArXiv, SocArXiv, EarthArXiv, TechRxiv, and Preprints.org.
- **Year-over-year growth** for each server and for the comparable servers combined.
- **Preprint to journal** for bioRxiv and medRxiv, overall and by subject category: the share of preprints with a journal link, the delay to publication, a Kaplan–Meier estimate that accounts for right censoring, and rates within one, two, and three years for cohorts with full follow-up.
- **Published versions** for Research Square, Preprints.org, and PsyArXiv: the share of each posting year that Europe PMC has matched to a journal article.

Every view has its own URL, for example [bioRxiv neuroscience](https://statsleelab.github.io/preprint-tracker/?server=biorxiv&category=neuroscience). Each chart has a CSV download.

## How to read the combined numbers

Sources differ in how far back their records go, so the dashboard does not add everything together.

- Combined totals and growth figures use only servers whose collected history is complete and current.
- A server is left out of the combined view, and flagged in the coverage table, when its collected history starts after the server opened, when its counts are Crossref DOI registrations (SSRN), or when its feed has stopped updating.
- The "All tracked" option shows every server together with a caution.

The [methodology page](https://statsleelab.github.io/preprint-tracker/methodology.html) has the definitions, the cross-posting audit, and the limits of each estimate.

Recorded journal links are lower for recent bioRxiv and medRxiv cohorts. A one-time audit found a matching journal article for 36.7% of unlinked preprints from a week in March 2023, against 10.8% for the same week in 2019, so most of that drop reflects links missing from the source. The [audit](https://statsleelab.github.io/preprint-tracker/methodology.html#linkage-trend) has the details.

## Data sources

| Servers | Source |
| --- | --- |
| bioRxiv, medRxiv | [bioRxiv and medRxiv API](https://api.biorxiv.org/) and its reports |
| arXiv | [Monthly submission statistics](https://arxiv.org/stats/monthly_submissions) |
| EarthArXiv | OAI-PMH metadata feed |
| SSRN, Research Square, ChemRxiv, PsyArXiv, SocArXiv, TechRxiv, Preprints.org | [Crossref REST API](https://www.crossref.org/documentation/retrieve-metadata/rest-api/) |
| Published versions for Research Square, Preprints.org, PsyArXiv | [Europe PMC REST API](https://europepmc.org/RestfulWebService) |

The published aggregates are [`docs/servers.json`](docs/servers.json) (posting volume for the nine additional servers), [`docs/data.json`](docs/data.json) (bioRxiv and medRxiv volume, categories, and journal links), and [`docs/links.json`](docs/links.json) (Europe PMC published-version counts).

## Run locally

Use Python 3.11 or later. Node 22 or later is needed for the JavaScript tests and the optional `npm run dev` command. The website and data pipeline have no external package dependencies.

```sh
python3 -m http.server 8000 --directory docs
```

Open [the local dashboard](http://localhost:8000/). The committed snapshot loads over HTTP.

## Refresh the data

```sh
python3 -m tracker.refresh
python3 -m tracker.validate docs/data.json
python3 -m tracker.extended
python3 -m tracker.europepmc
python3 -m unittest discover -s tests
npm test
```

The default cutoff is yesterday in UTC. The update fetches recent preprint details and current monthly, category, and publication reports. It scans the API’s journal-date feed over a rolling 45-day window and rotates through older publication months to pick up links added after their journal publication date. It caches completed date ranges and keeps daily preprint records from the start of tracking. The live snapshot is written only after the new feed windows and source reports validate. A failed workflow leaves the previous published snapshot in place.

Run `python3 -m tracker.refresh --offline` to reproduce the committed aggregate file from the cached reports and API windows without network access.

The extended series uses arXiv's monthly submission report, EarthArXiv's metadata feed, and Crossref records for seven other servers. New Crossref histories can start with recent months and expand in three-month batches on daily runs. Each server's coverage is shown on the dashboard. If an extended source refresh fails, its last successful counts and coverage date are retained. Run `python3 -m tracker.extended --offline` to rebuild its aggregate file from the committed cache.

For a fresh historical bootstrap of the dated-link feed, run the following with the desired last completed date, then run the regular refresh. Each successful month is cached, so an interrupted bootstrap can resume.

```sh
python3 -m tracker.api pubs --through YYYY-MM-DD
python3 -m tracker.refresh --as-of YYYY-MM-DD
```

An older rebuild needs its own cache, state, and output paths. The live source can revise historical linkage and metadata. A rebuild from live APIs reflects the metadata available when fetched.

## Repository layout

| Path | Purpose |
| --- | --- |
| `tracker/api.py` | Validates paginated source windows and saves normalized metadata |
| `tracker/reports.py` | Reads the source count reports |
| `tracker/analysis.py` | Computes cohort statistics from those inputs |
| `tracker/refresh.py` | Orchestrates updates and exports `docs/data.json` |
| `tracker/extended.py`, `tracker/crossref_sources.py`, `tracker/native_sources.py` | Collect the additional servers and export `docs/servers.json` |
| `tracker/europepmc.py` | Counts preprints with a published version in Europe PMC and exports `docs/links.json` |
| `docs/` | The static site: `app.js` renders the page, `charts.js` draws the charts, `metrics.js` holds the calculations and coverage rules |
| `data/` | Cached source responses used to rebuild the aggregates |
| `tests/` | Python and JavaScript tests |

## GitHub Pages

The workflow in `.github/workflows/dashboard.yml` refreshes the data every day at 10:17 UTC and publishes the static `docs/` directory.

In **Settings → Pages → Build and deployment**, the branch source is **main /docs**. GitHub Pages builds the site on a regular push. The workflow requests a branch build through the GitHub Pages API after a scheduled or manual refresh because a push made with the workflow token does not start a Pages build by itself. The workflow also supports selecting **GitHub Actions** as the publishing source, using the same directory as its deployment artifact.

To publish on demand, use **Actions → Refresh and publish dashboard → Run workflow** from `main`. Clear the refresh option to publish the committed snapshot.

## Cite and reuse

Suggested citation, with the date of the snapshot you used:

> The Lee Lab. Preprint Tracker. https://statsleelab.github.io/preprint-tracker/ (snapshot of *date*).

Citation metadata is in [`CITATION.cff`](CITATION.cff).

- **Data.** The aggregate counts in `docs/servers.json`, `docs/data.json`, and `docs/links.json` are available under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/); see [`LICENSE-DATA.md`](LICENSE-DATA.md). The underlying records remain subject to each source's terms.
- **Code.** The source code is available under the [MIT License](LICENSE).

## Feedback

Report a wrong count, a missing server, or a broken view in the [issue tracker](https://github.com/statsleelab/preprint-tracker/issues).
