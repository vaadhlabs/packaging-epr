# Packaging filings

Oregon and Colorado already charge brands a yearly fee for the packaging they sell into the state, and California sends its first invoices in January 2027. The fee is units sold, times the weight of each packaging component, times the state's rate for that material. Circular Action Alliance, which runs the program in all three states, wants the report on 2026 sales and packaging by 31 May 2027. A small food or beauty brand usually doesn't know those weights. Its jar, lid and label suppliers do.

This repo holds the two pieces for the six-week test that starts on 5 January 2027. The checker tells a brand which of the three states reach it, what could exempt it and which dates matter. The spec form is where a supplier enters a packaging component once and decides whether other brands buying the same item may use the figures. Everything else in the test runs on a spreadsheet.

## Run it

You need Docker. From a clean checkout:

```bash
docker compose up --build
```

Then open:

- http://localhost:3000 for the checker
- http://localhost:3000/spec/sample-quill-creek-closures for the spec form, as a supplier would see it

If port 3000 is taken, run `WEB_PORT=3080 docker compose up --build` and use that port instead.

The first start creates the database and adds one made-up brand, Quill Creek Provisions, with four SKUs, four suppliers and four spec requests. Ridgeline Glass has answered. Coastal Closures is the open request linked above. Brightprint Labels was asked 25 days ago and hasn't answered, so the worker flags it overdue in its log. Restarting never re-seeds: anything you enter stays until you run `docker compose down -v`, which wipes the database.

## Asking a supplier for specs

Requests are created from the command line, so there's no admin screen to protect:

```bash
docker compose exec web npm run request -- --brand "Quill Creek Provisions" --supplier "Coastal Closures" --email orders@coastalclosures.example --item "63 mm metal lug lid" --item "70 mm polypropylene lid"
```

It prints a link to email the supplier. The link is the only key to that request, so send it to the supplier's contact and nobody else. To see where every request stands, and how long each has been open:

```bash
docker compose exec web npm run requests
```

The worker checks every ten minutes and logs any request open for more than 21 days, since the test counts specs returned within three weeks. Watch it with `docker compose logs -f worker`.

## What's in here

`checker/` is the obligation checker on its own: state rules as data, each with its source and the day it was last read, and a `check()` function with no dependencies. It's MIT-licensed so it can be published as open source. Its tests run with `npm test` (Node 22.6 or later).

`app/` is one Node server, one worker and the two browser pages. Node 24 runs the TypeScript sources directly. Only the pages are built, by Vite. The database is plain SQL in `app/migrations/`, applied in order on start.

The checker page never calls the server, so it can also be hosted on its own. `npm run build:checker -w app` writes it alone to `app/dist-checker/`, with a security-headers file that blocks the page from sending anything anywhere, a robots file and a 404 page. Set `VITE_CONTACT_EMAIL` at build time to show a line inviting brands to write in.

Nothing is hosted yet. When it is, the plan agreed on 17 December 2026 is Cloudflare Pages on its free pages.dev address, uploading that folder directly so the repo itself is never pushed, and no contact line until there's a business address.

## Keeping the state rules honest

The rules live in `checker/src/rules.ts`. When you change one, re-read the source, update its `checkedOn` date and keep the quote that backs it. Where sources disagree, add both sides to the state's `disputes` list rather than picking one: the page shows disputes as they are.

## Not here yet, on purpose

No sign-in, billing, filing or fee calculation. The plan for the test says not to build the platform, and none of that matters unless the test passes on 15 February 2027. Nothing is deployed anywhere: no cloud account, no pipeline.
