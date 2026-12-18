-- Brands ask suppliers for specs from their Packaging tab now, and we email
-- the link for them. Who asked gets the supplier's replies; emailed_at says
-- when the link last went out. Requests made on the command line leave
-- requested_by empty.
alter table spec_requests add column requested_by uuid references users(id) on delete set null;
alter table spec_requests add column emailed_at timestamptz;

-- The product's name as a sales file gives it (Shopify's "Lineitem name",
-- Amazon's "product-name"), so a SKU that isn't listed yet comes with a
-- name to suggest. Lines imported before this have none.
alter table sales_lines add column product_name text;
