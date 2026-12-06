# Preprint Tracker

Preprint Tracker compares posting volume across 11 preprint servers. Combined totals and growth figures use only the servers with complete, current coverage; the others keep their own views and a coverage note. Journal publication rates, delays, and right-censored survival use the bioRxiv and medRxiv publication feeds.

## Run locally

Use Python 3.11 or later. Node 22 or later is needed for the JavaScript tests and the optional `npm run dev` command. The website and data pipeline have no external package dependencies.

```sh
python3 -m http.server 8000 --directory docs
```

Open [the local dashboard](http://localhost:8000/). The committed snapshot loads over HTTP. Read [the methodology](docs/methodology.html) for definitions and source links.

## Refresh the data

```sh
python3 -m tracker.refresh
python3 -m tracker.validate docs/data.json
python3 -m tracker.extended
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

- `tracker/api.py` validates paginated source windows and saves normalized metadata.
- `tracker/reports.py` reads the source count reports.
- `tracker/analysis.py` computes cohort statistics from those inputs.
- `tracker/refresh.py` orchestrates updates and exports `docs/data.json`.
- `tracker/extended.py` combines the additional posting totals in `docs/servers.json`.
- `docs/` renders the committed aggregates and contains the [methodology page](docs/methodology.html).

## GitHub Pages

The workflow in `.github/workflows/dashboard.yml` refreshes the data every day at 10:17 UTC and publishes the static `docs/` directory. The dashboard is available at [Preprint Tracker](https://statsleelab.github.io/preprint-tracker/).

In **Settings → Pages → Build and deployment**, the branch source is **main /docs**. GitHub Pages builds the site on a regular push. The workflow requests a branch build through the GitHub Pages API after a scheduled or manual refresh because a push made with the workflow token does not start a Pages build by itself. The workflow also supports selecting **GitHub Actions** as the publishing source, using the same directory as its deployment artifact.

To publish on demand, use **Actions → Refresh and publish dashboard → Run workflow** from `main`. Clear the refresh option to publish the committed snapshot.

## Cite and reuse

The aggregate counts in `docs/servers.json` and `docs/data.json` are available under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The underlying records remain subject to each source's terms. The notice is in `LICENSE-DATA.md`, and citation metadata is in `CITATION.cff`.
