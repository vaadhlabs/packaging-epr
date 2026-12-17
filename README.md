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

## Adding a brand that signs up

Add the brand with its SKUs. A Shopify product export works as the SKU file: the SKU code in the first column, the product name in the second.

```bash
docker compose exec -T web npm run brand -- --name "Larch Hill Apothecary" --contact "Sam Okafor" --email sam@larchhill.example --skus-csv - < skus.csv
```

Or name SKUs one at a time with `--sku "LH-BALM-2=Lip balm, 2 oz tin"`. Running it again adds new SKUs and renames changed ones; nothing gets deleted.


Requests are created from the command line, so there's no admin screen to protect:

```bash
docker compose exec web npm run request -- --brand "Quill Creek Provisions" --supplier "Coastal Closures" --email orders@coastalclosures.example --item "63 mm metal lug lid" --item "70 mm polypropylene lid"
```

It prints a link to email the supplier. The link is the only key to that request, so send it to the supplier's contact and nobody else. To see where every request stands, and how long each has been open:

```bash
docker compose exec web npm run requests
```

## Turning specs into the spreadsheet

Once suppliers answer, list what the brand may use. Each spec has a short id:

```bash
docker compose exec web npm run specs -- --brand "Larch Hill Apothecary"
```

That list includes specs other brands asked for, when the supplier agreed any brand buying the same item may use them. Then say which products each component goes on, and how many per product:

```bash
docker compose exec web npm run link -- --brand "Larch Hill Apothecary" --component ba390f8a --sku LH-SALVE-10 --units 1
```

A spec the supplier shared with one brand only can't be linked to another brand's SKU: the command refuses and tells you to send that supplier a request. Add `--remove` to take a component off a SKU.

To get it all into the spreadsheet, export one brand to CSV. There's a row per SKU and component with the weight per SKU worked out. SKUs with no packaging linked and specs not on any SKU get rows of their own, so the gaps show.

```bash
docker compose exec -T web npm run -s export -- --brand "Larch Hill Apothecary" > larch-hill-packaging.csv
```

The worker checks every ten minutes and logs any request open for more than 21 days, since the test counts specs returned within three weeks. Watch it with `docker compose logs -f worker`.

## What's in here

`checker/` is the obligation checker on its own: state rules as data, each with its source and the day it was last read, and a `check()` function with no dependencies. It's MIT-licensed so it can be published as open source. Its tests run with `npm test` (Node 22.6 or later).

`app/` is one Node server, one worker and the two browser pages. Node 24 runs the TypeScript sources directly. Only the pages are built, by Vite. The database is plain SQL in `app/migrations/`, applied in order on start.

The checker page never calls the server, so it can also be hosted on its own. `npm run build:checker -w app` writes it alone to `app/dist-checker/`, with a security-headers file that blocks the page from sending anything anywhere, a robots file and a 404 page. Set `VITE_CONTACT_EMAIL` at build time to show a line inviting brands to write in.

When at least one state applies, the page offers to file for the brand. The test quotes two prices to half the leads each, so the link in each email carries one: `?price=1500` or `?price=3000`. Without one, the page leaves the price for the call. Set `VITE_BOOKING_URL` at build time to show a booking button, or `VITE_CONTACT_EMAIL` to show an address. With neither, it asks the reader to reply to the email that brought them.

The checker is live at https://packaging-law-checker.pages.dev, on Cloudflare Pages. For now the project sits in a Cloudflare account shared with other work. The plan is a separate account for this product, and moving means creating the project there and redeploying. Only the checker is hosted: the spec form, server and database stay local.

To redeploy after changing the checker, log in once with `npx wrangler@4.175.0 login`, then run:

```bash
nvm use && sh scripts/deploy-checker.sh
```

The live page leaves out the filing offer and keeps search engines away until those are switched on. Run it with `SHOW_OFFER=1` once counsel has read the offer, and `SEARCH_INDEXING=1` when the Oregon email is ready to go.

## Keeping the state rules honest

The rules live in `checker/src/rules.ts`. When you change one, re-read the source, update its `checkedOn` date and keep the quote that backs it. Where sources disagree, add both sides to the state's `disputes` list rather than picking one: the page shows disputes as they are.

## Not here yet, on purpose

No sign-in, billing, filing or fee calculation. The plan for the test says not to build the platform, and none of that matters unless the test passes on 15 February 2027. Apart from the static checker, nothing is deployed, and there is no pipeline.
