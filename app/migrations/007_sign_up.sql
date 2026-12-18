-- A brand can set itself up from the checker. The sign-up is an ordinary
-- sign-in email that also carries the brand's name; the brand is only made
-- once the address is proven, so nobody can claim a brand's name, or name
-- someone else as its owner, with an address they don't hold.
alter table sign_in_tokens add column sign_up_brand text;

