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
- http://localhost:3000/sign-in for the screens brands and our staff sign in to
- http://localhost:8025 for the mail catcher, where every email the app sends lands instead of going out

If port 3000 is taken, run `WEB_PORT=3080 docker compose up --build` and use that port instead. `MAIL_WEB_PORT` moves the mail catcher the same way.

The first start creates the database, loads CAA's 2027 fee rates and adds one made-up brand, Quill Creek Provisions, with four SKUs, five suppliers, five spec requests and a year of sales from Shopify, Amazon and a wholesale sheet that overlap the way real files do. Ridgeline Glass and Pinecrest Paperboard have answered. Coastal Closures is the open request linked above. Brightprint Labels was asked 25 days ago and hasn't answered, so the worker flags it overdue in its log. Restarting never re-seeds: anything you enter stays until you run `docker compose down -v`, which wipes the database.

## The whole journey, on one machine

From a fresh `docker compose up`, with nothing set up by hand. Every email lands in the mail catcher at http://localhost:8025.

1. On the checker at http://localhost:3000, enter sales above a state's threshold. The offer at the bottom links to **Set up your brand**. Give a brand name and an email, and use the code or link from the email.
2. As the owner, upload the samples in `app/sample/` on **Sales files**: the Shopify, Amazon and wholesale files.
3. On **Packaging**, add the SKUs the files brought in (named from the files), then ask a supplier, with any address: the request arrives in the mail catcher.
4. Open the link in that email and fill in the form as the supplier. The owner gets an email saying the details are in.
5. Back on **Packaging**, put each item on the products that use it. The estimate fills in, with what's still missing listed.
6. Sign in as `staff@example.test`. On the brand's **Our calls** tab, answer the size questions and settle look-alike orders; on **Billing**, set the price.
7. Alerts open and close on the worker's round, every 10 minutes. `docker compose restart worker` runs one now; set `WORKER_INTERVAL_SECONDS` for a shorter round.
8. As the owner, on **Billing**, ask to pay the deposit; staff get an email, and record the money on the same tab. The owner gets a receipt.
9. As the owner, download each state's file on **Reports**.

`app/e2e/screens.test.ts` walks the same path over HTTP and reads the emails back from the mail catcher: `npm run test:e2e -w app` against a running stack.

## Signing in

There are no passwords. You enter your email address, and we send a link and a six-digit code, either of which signs you in once within 15 minutes. Five wrong codes and that email's code stops working. Asking with an address we don't know gets the same answer as a real one and sends nothing, so the page can't be used to find out who has an account.

A brand can set itself up at `/start`, which the checker links to when the app serves it. The person gives the brand's name and their email, and gets the same link and code. The brand is only made, with them as its owner, once they use one, so nobody can claim a brand's name, or name someone else as its owner, with an address they don't hold. A name already on file is refused, with a pointer to that brand's owners. The hosted checker has no app behind it and shows no sign-up link: the link is only built in when `vite.config.ts` builds the app's own pages.

Staff can also add a brand from the brand list. If they give the owner's email, that person becomes its owner and gets an invitation. Either way, staff get a "no price set" alert until they set the brand's price on its Billing tab, since the owner can't pay a deposit before then.

Three kinds of people sign in:

- **Staff** (us) see every brand and the list of brands, and can add a brand. Staff are only ever added from the command line.
- A brand's **owners** see its estimate, upload its sales files and add or remove people.
- A brand's **members** see the estimate and upload sales files.

Suppliers never sign in. Their spec links stay the only key they need.

The sample install has a staff account, `staff@example.test`, and Quill Creek's owner `dana@quillcreek.example` and member `sam@quillcreek.example`. Sign in as any of them and read the code in the mail catcher. To add yourself as staff:

```bash
docker compose exec web npm run staff -- --email you@yourdomain.com --name "Your Name"
```

`--remove` takes staff access away and signs that person out everywhere. Removing someone from a brand on its People tab cuts their access on their next click: access is checked against their brands on every request.

Locally, email goes to the mail catcher and never leaves the machine. Every sender is a `Mailer` in `app/src/mail/mailer.ts`: SMTP when `MAIL_SMTP` is set, the server log when it isn't. A provider, once chosen, is one more `Mailer` picked there. Email is sent after the change it reports is saved; a failed email to a supplier says so and leaves the request in place to send again. Sending from a queue, so an email outage never shows up on a screen, is worth doing once a provider is chosen.

## What changed, and what needs attention

Every change lands in an audit trail in the same transaction as the change itself: sign-ins, people added or removed, sales files imported, spec requests sent, what suppliers sent through their links, packaging linked to products, category picks and order matches. The database refuses to change or delete a row of it, for us as much as anyone. Each brand's Activity tab shows its history, newest first. The commands that change things take `--by "Name"` so the record says who ran them; without it, the record says the command line. Nothing is ever removed from the trail. How long it must be kept is a question for counsel.

The worker also keeps a list of what needs attention, and opens or closes each item itself as things change, so nobody dismisses anything by hand:

- **For the brand:** sales with a SKU that isn't on its product list, and no sales uploaded for the year by 15 January.
- **For both of us:** the 31 May report coming up while the figure still has gaps, with warnings at 60, 30, 14 and 7 days.
- **For our staff only:** a supplier more than three weeks late, a component no rule can place, a product sold with no packaging on file, and a pair of orders that might be one.

Each round, the worker emails what's new: one email per person, listing everything, never one per alert. A brand's owners get the brand's alerts and staff get everything. Members see alerts on the Activity tab but aren't emailed. Choosing who gets what is a later setting. The 15 January date and the warning days are placeholders in `app/src/alerts/rules.ts`.

## Reports for CAA

Each brand's Reports tab adds its packaging up by CAA reporting category for every state, which is what CAA's annual supply report asks for, and lists what has to be settled before it can go: products sold with no packaging, components no rule could place, orders that might be counted twice, suppliers still to answer. Every download is recorded in the audit trail. The same file comes from the command line:

```bash
docker compose exec -T web npm run -s report -- --brand "Larch Hill Apothecary" --state CA > larch-hill-ca-supply.csv
```

The columns are ours for now. CAA's upload template sits behind its producer portal, which we haven't seen. When we have it, change the columns in `app/src/reports/supply.ts` and the layout name there; the figures underneath stay the same. Reports still go to CAA by hand: whether we can upload them for a brand is a question for counsel.

## Billing

Each brand pays a fixed price for all three states, set per brand on its Billing tab by our staff, with a deposit that counts toward it and comes back if we can't file. The test quotes two prices, so there's no default.

No payment provider is connected, so nobody enters card details here. When an owner presses the pay button, our staff get an email asking them to send that owner a payment link, and the owner gets a note saying one is coming. When the money lands, staff record it on the same tab, with how it was paid and a reference, and the owners get a receipt by email. Refunds are recorded the same way. Members can see billing but can't ask to pay.

Payments go through a provider interface in `app/src/billing/provider.ts`, and `PAYMENTS=manual`, the default and only choice, is the hand-run flow above. A real provider is one more implementation: its `start()` returns a checkout address and the pay button goes there, and its webhook reader hands what it reads to `recordPayment`, the one place a payment becomes paid whoever reports it. Stripe's test mode would slot in the same way, but it needs an account, so it isn't here.

## Products and spec requests

A brand does this itself on its Packaging tab, and anyone in the brand can:

- **Products.** Paste a list, one product a line: the SKU code, a comma or a tab, then the name. The first two columns of a spreadsheet paste straight in. A SKU in the sales files that isn't on the list is shown with the name the file gives it (Shopify's line item name, Amazon's product name), ready to add.
- **Asking a supplier.** The supplier's name, their email and what the brand buys from them. We email them the link to the spec form, from us, with replies going to the person who asked. With no email, the page gives the link to send by hand. A request still open can be emailed again, or its link copied.
- **Linking.** Each spec a supplier sent is listed with the products it's on. Pick a product and how many go on each one.

A brand sees the specs from its own requests, and specs a supplier shared with any buyer from a supplier it has asked. A spec shared with one brand only is invisible to every other brand: asking to link it answers as if it didn't exist, without naming the brand it belongs to.

The same things work from the command line, through the same rules (`app/src/packaging/actions.ts`), and land in the audit trail the same way:

```bash
docker compose exec -T web npm run brand -- --name "Larch Hill Apothecary" --contact "Sam Okafor" --email sam@larchhill.example --skus-csv - < skus.csv
```

Or name SKUs one at a time with `--sku "LH-BALM-2=Lip balm, 2 oz tin"`. Running it again adds new SKUs and renames changed ones; nothing gets deleted.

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

## Working out what a brand owes

The fee in each state is units shipped there, times the weight of each packaging component, times CAA's rate for that component's category. Three steps get a brand there.

First, import its sales. Three kinds of file work, and the command tells which it has from the columns:

- **Shopify:** in Shopify admin, export orders as CSV.
- **Amazon:** in Seller Central, download the All Orders report as a flat file (Reports, Fulfillment, All Orders).
- **Wholesale:** a sheet saved as CSV, with an invoice or order number, date, ship-to state, SKU and quantity. `app/sample/wholesale-template.csv` has the columns. If quantities are in cases, add a "Units per case" column. If a wholesale order was also entered in Shopify, put its Shopify number in a "Shopify order" column.

```bash
docker compose exec -T web npm run sales -- --brand "Larch Hill Apothecary" --file - < orders_export.csv
docker compose exec -T web npm run sales -- --brand "Larch Hill Apothecary" --file - < amazon-all-orders.txt
docker compose exec -T web npm run sales -- --brand "Larch Hill Apothecary" --file - < wholesale.csv
```

Within one source, an order line counts once by order number, SKU and ship-to state, so importing an overlapping export again adds nothing. If an order's quantity has changed since the first import, the command keeps the first figure and lists the order so you can check it. Cancelled orders, orders shipped abroad, local pickups, Amazon orders not yet shipped and items with no SKU are left out and counted.

The same order often turns up in two files: a wholesale order also entered in Shopify as a draft, or a Shopify order that Amazon packed and shipped. The estimate counts it once, at the largest quantity any file gives, when a file links the two. The wholesale sheet's "Shopify order" column does this. So does the merchant order ID in Amazon's report, and an Amazon order number in a Shopify order's notes or tags. When nothing links them, both count, because under-reporting is the costlier mistake. A wholesale order that matches a store order's SKU, state and quantity within a week is listed under "Maybe counted twice". Staff settle each one on the brand's "Our calls" tab, which only staff see, with a reason; or from the command line:

```bash
docker compose exec web npm run match -- --brand "Larch Hill Apothecary" --order "Wholesale INV-2044" --with "Shopify #1004" --same --by "Raj" --reason "Same PO, entered in Shopify as a draft"
```

Use `--separate` instead when they really are two orders. If most of a brand's Amazon orders have a Shopify twin on the same day, the estimate says so: the store is probably pulling Amazon orders in, and both files carry the same sales.

Second, place each component in CAA's categories. The rules work from the spec form's material and kind of item, but CAA also splits by size and, for some plastics, colour, which the form doesn't ask. The "Our calls" tab lists every component on the brand's products with where it lands in each state, puts the ones that need an answer first, and takes the yes-or-no answers and hand-picked categories, recording who gave each. Both tabs and the commands below share the rules in `app/src/packaging/decisions.ts`. From the command line, look at a component to see where it lands in each state and what's missing:

```bash
docker compose exec web npm run component -- --component ba390f8a
```

Then answer for it. Small format means two or more sides measure 2 inches or less. The answers describe the item, so they serve every brand using the spec:

```bash
docker compose exec web npm run component -- --component ba390f8a --small no --clear yes --by "Raj"
```

Where the rules can't decide (polystyrene, laminates, most paper in California), pick the category yourself, with a reason someone checking the filing would follow. `--clear-category` undoes a pick.

```bash
docker compose exec web npm run component -- --component ba390f8a --state CA --category PF12N --by "Raj" --reason "Uncoated label stock, mixed paper"
```

Third, run the estimate:

```bash
docker compose exec web npm run -s fees -- --brand "Larch Hill Apothecary"
docker compose exec -T web npm run -s fees -- --brand "Larch Hill Apothecary" --csv > larch-hill-fees.csv
```

It covers the sales on the next 31 May report (2026 sales, until 31 May 2027) unless you give `--year`. For Oregon and Colorado it also shows the optional flat fee for producers supplying 10 tons or less, and which is lower. Anything it couldn't price is listed rather than counted as zero: SKUs with no packaging linked, SKUs the brand hasn't listed, components still waiting for an answer, and suppliers who haven't sent specs yet. The CSV has a line per state, SKU and component, with the order count, who sent the spec, the category and why, and the CAA document and page the rate came from. Each run is saved, and the summary says what the last one came to.

Two things to say whenever you show a brand a figure. CAA's 21 October 2026 webinar says 2026 sales set the **2028** fees, and CAA hasn't published 2028 rates, so the estimate uses 2027's and says so. And California's 2027 rates are still preliminary until the state approves CAA's plan.

## Keeping the fee rates honest

The rates live in `app/src/fees/rate-data.ts`, one row per CAA category with the document and page it came from, and each document has the date it was read. They load on every start. When CAA publishes or revises a schedule, add a new source and new rows with the date they took effect. Don't edit the old rows: the loader closes them, so an estimate can be rerun with `--as-of` to show what it said before. The category rules live in `app/src/fees/categories.ts`, and a test checks that every category they can pick has a rate.

## What's in here

`checker/` is the obligation checker on its own: state rules as data, each with its source and the day it was last read, and a `check()` function with no dependencies. It's MIT-licensed so it can be published as open source. Its tests run with `npm test` (Node 22.6 or later).

`app/` is one Node server, one worker and three browser pages: the checker, the supplier spec form and the signed-in screens. Node 24 runs the TypeScript sources directly. Only the pages are built, by Vite. The database is plain SQL in `app/migrations/`, applied in order on start.

`npm test` runs the unit tests and needs nothing running. The end-to-end test signs people in through real email against a running copy, so start `docker compose up` first, then run `npm run test:e2e -w app`. Point it elsewhere with `E2E_BASE` and `E2E_MAIL`. It makes its own brand and people each time, so it can run again on the same database.

The checker page never calls the server, so it can also be hosted on its own. `npm run build:checker -w app` writes it alone to `app/dist-checker/`, with a security-headers file that blocks the page from sending anything anywhere, a robots file and a 404 page. Set `VITE_CONTACT_EMAIL` at build time to show a line inviting brands to write in.

When at least one state applies, the page offers to file for the brand. The test quotes two prices to half the leads each, so the link in each email carries one: `?price=1500` or `?price=3000`. Without one, the page leaves the price for the call. Set `VITE_BOOKING_URL` at build time to show a booking button, or `VITE_CONTACT_EMAIL` to show an address. With neither, it asks the reader to reply to the email that brought them.

The checker is live at https://packaging-law-checker.pages.dev, on Cloudflare Pages. For now the project sits in a Cloudflare account shared with other work. The plan is a separate account for this product, and moving means creating the project there and redeploying. Only the checker is hosted: the spec form, server and database stay local.

To redeploy after changing the checker, log in once with `npx wrangler@4.175.0 login`, then run:

```bash
nvm use && sh scripts/deploy-checker.sh
```

What the live page shows is set in `scripts/checker-live.env`, so a plain redeploy keeps it as it is. Since 17 December 2026 the offer is on and search engines are kept away. To change either, edit that file, commit it and redeploy. `SEARCH_INDEXING=1` is the one to set when the Oregon email is ready to go.

## Keeping the state rules honest

The rules live in `checker/src/rules.ts`. When you change one, re-read the source, update its `checkedOn` date and keep the quote that backs it. Where sources disagree, add both sides to the state's `disputes` list rather than picking one: the page shows disputes as they are.

## Not here yet, on purpose

No real email sending, no payment provider, and no upload to CAA: those wait on choices made when this goes live. Products, spec requests, categories and "maybe counted twice" pairs are still set from the command line; the screens show them. Apart from the static checker, nothing is deployed, and there is no pipeline.
