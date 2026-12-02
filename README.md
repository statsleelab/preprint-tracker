# Preprint Tracker

Preprint Tracker is a static research dashboard for first postings and reported journal links on bioRxiv and medRxiv. It shows annual, monthly, and cumulative volume, comparable year-over-year growth, publication status, 1/2/3-year rates, observed delays, and right-censored survival. The AI-era view marks November 2022 and compares equal windows around it.

## Run locally

Use Python 3.11 or later. Node 22 or later is needed for the JavaScript tests and the optional `npm run dev` command. The website and data pipeline have no external package dependencies.

```sh
python3 -m http.server 8000 --directory site
```

Open [the local dashboard](http://localhost:8000/). The committed snapshot loads over HTTP. Read [the methodology](site/methodology.html) for definitions and source links.

## Refresh the data

```sh
python3 -m tracker.refresh
python3 -m tracker.validate site/data.json
python3 -m unittest discover -s tests
npm test
```

The default cutoff is yesterday in UTC. The update fetches recent preprint details and current monthly, category, and publication reports. It scans the API’s journal-date feed over a rolling 45-day window and rotates through older publication months to pick up links added after their journal publication date. It caches completed date ranges and keeps daily preprint records from the start of tracking. The live snapshot is written only after the new feed windows and source reports validate. A failed workflow leaves the previous published snapshot in place.

Run `python3 -m tracker.refresh --offline` to reproduce the committed aggregate file from the cached reports and API windows without network access.

For a fresh historical bootstrap of the dated-link feed, run the following with the desired last completed date, then run the regular refresh. Each successful month is cached, so an interrupted bootstrap can resume.

```sh
python3 -m tracker.api pubs --through YYYY-MM-DD
python3 -m tracker.refresh --as-of YYYY-MM-DD
```

An older rebuild needs its own cache, state, and output paths. The live source can revise historical linkage and metadata. A rebuild from live APIs reflects the metadata available when fetched.

- `tracker/api.py` validates paginated source windows and saves normalized metadata.
- `tracker/reports.py` reads the source count reports.
- `tracker/analysis.py` computes cohort statistics from those inputs.
- `tracker/refresh.py` orchestrates updates and exports `site/data.json`.
- `site/` renders the committed aggregates and contains the [methodology page](site/methodology.html).

## GitHub Pages

The workflow in `.github/workflows/dashboard.yml` refreshes the data every day at 10:17 UTC and deploys the static `site/` directory. Pushes affecting the site publish the checked-in snapshot. A manual run offers the option to refresh first.

To enable the initial deployment, a repository administrator opens **Settings → Pages → Build and deployment** and selects **GitHub Actions** as the source. Then open **Actions → Refresh and publish dashboard → Run workflow**, choose `main`, and leave the refresh option unchecked to publish the committed snapshot. The deployment job displays the Pages URL. GitHub determines whether Pages is available for a private repository from its plan and organization settings.
