# NoBroker Loans Catalog

> **Moved (28 Dec 2026):** the catalog now lives in NB 360 → Banks → Payout catalog (https://nb360.nbloans.workers.dev/#banks).
> This site's catalog pages redirect there. Downloads and the change log are for NB 360 super admins only. `/refer` and `/api/vh` are unchanged.

Catalog website with NB, FinWizz and Vehicle Loans views and PDF downloads.

### CarDekho update - 10 December 2026

The vehicle catalogue now uses the December 2026 new-car channel scheme (10 December), used-car payout scheme, and subvention grid. The refresh contains 257 new-car rows, 41 used-car rows across Delta/Gamma/Alpha, 85 subvention rows, and 171 vehicle classifications.

Payout rates are calculated once from the supplied source rates: `ROUNDDOWN(source percentage points * 0.90, 2)`. For example, `3.75%` becomes `3.37%`, `1.75%` becomes `1.57%`, and `0.65%` becomes `0.58%`. The stored data is already adjusted; the page and PDF must not multiply it again. Use decimal or integer arithmetic and apply truncation after multiplication if the multiplier changes. Explicit new-car payout adjustments in the conditions use the same basis; loan ROI, eligibility thresholds, and proportional slab modifiers remain unchanged. All subvention grid rates, fees, tenors and deductions remain as supplied, including the 30 numbered terms (the source skips number 15).

`vehicle-data.json` supplies both the page and its PDF. `vehicle-pdf-terms.json` supplies the used-car annexure. Neither file is part of the main Supabase catalogue feed. Validation checked all 539 numeric payout cells against the source grids and retained the December subvention values without scaling.

## Pages and data

- `index.html`, `script.js`, `styles.css`: NB and FinWizz catalog.
- NB catalog: browsers load `/api/catalog` (`api/catalog.js`, a Vercel function). Only that function reads Supabase, server-side, with a secret key. Browsers never contact Supabase. See "Catalog data path" below.
- `finwizz-data.json`: FinWizz product data.
- `vehicle-loans.html`, `vehicle-loans.js`, `vehicle-loans.css`: Vehicle Loans catalog.
- `vehicle-data.json` and `vehicle-pdf-terms.json`: vehicle product data and PDF terms.
- `bank_logos.png`, `bank_logos_2.png`, `bank_logos_3.png`, `rich-pages.jpg` and `assets/catalog/`: bank logos and PDF artwork. The shared PDF and logo code is embedded at the top of both `script.js` and `vehicle-loans.js`. Change both copies together.
- `theme.css`, `theme.js`: shared look and the phone layout for all catalog pages.
- `analytics.js`: consent banner and tracking (see Analytics).
- `refer/`: Refer & Earn page and referral tools. `api/vh/` runs its OTP in demo mode (`api/_lib/demo.js`, `api/_lib/vh-allowlist.js`).
- `assets/partner-qr.png`: supplied partner QR.

## Deploy

Static site on Vercel with serverless functions in `api/`. There is no build step. Merge to `main` and Vercel deploys it. Set the environment variables listed under "Catalog data path" before deploying.

## Catalog data path

Google Sheet *Catalogue Feed - BA Team Sheet* → tab **Core Sheet** → Apps Script `syncCatalog` (kept in the sheet, not in this repo) → Supabase `catalog_products` + `catalog_metadata` → `api/catalog.js` → browser.

`api/catalog.js` is read-only. It returns the columns the site renders, drops rows marked "Not to include in catalog", and is cached at the edge for 30 s.

### Setup (in this order)

1. In Vercel → Project → Settings → Environment Variables, add for Production (and Preview if used):
   - `CATALOG_SUPABASE_URL` = `https://lbyqsdhzbhumxapibxzg.supabase.co`
   - `CATALOG_SUPABASE_SECRET_KEY` = a backend `sb_secret_…` key for that project (Supabase → Project Settings → API Keys). Never commit it or prefix it with `NEXT_PUBLIC_`.
2. Deploy, then open `https://<site>/api/catalog`. It should return JSON with `records`. Check that the catalog page loads.
3. Only after step 2 works, stop anonymous reads in Supabase (SQL editor):

```sql
-- See which policies let visitors read the catalog tables
select tablename, policyname, roles, cmd from pg_policies
where schemaname = 'public' and tablename in ('catalog_products', 'catalog_metadata');

-- Drop each read policy listed above, one statement per policy, e.g.:
-- drop policy "<policy name>" on public.catalog_products;

alter table public.catalog_products enable row level security;
alter table public.catalog_metadata enable row level security;
revoke all on public.catalog_products, public.catalog_metadata from anon, authenticated;

-- Stop broadcasting catalog changes over Realtime (skip if a table is not in the publication)
alter publication supabase_realtime drop table public.catalog_products, public.catalog_metadata;
```

The Apps Script sync uses a secret key, which is not affected by these changes. After step 3, the old public key returns no catalog data, and `/api/catalog` keeps working.

## Catalog change log (changes since last download)

After a visitor signs in, the download panel lists NoBroker catalog changes since that browser's last NoBroker PDF download: new banks, new products/codes, updated payout, cities, payment basis and conditions (old → new), and removals. The first time on a device it shows the last 30 days. Changed banks and codes are highlighted in the catalog for the rest of the visit. "Show" / "Show all changed banks" filters the catalog to them using comma search.

- Source: `public.catalog_changes` in Supabase. A trigger on `catalog_products` fills it on every insert, update or delete, so every Apps Script sync is logged. Row moves alone (`sourceRow`) are not logged. The website never writes to it.
- Read through `POST /api/catalog-changes` with a Clerk session token (`api/catalog-changes.js`, server-side, same `CATALOG_SUPABASE_*` settings). Without a valid sign-in it returns 401. It collapses several edits to one product into a single net change, hides "Not to include in catalog" rows the same way `/api/catalog` does, and looks back at most 366 days.
- The last-download time is kept in the browser (`localStorage` key `nb_last_catalog_download`) and set after a successful NoBroker PDF download.
- 3rd Party and Vehicle Loans are files in this repository, not Supabase, so they have no change log.
- Logging starts when the trigger is created. Earlier changes were not recorded anywhere.

### Full change log and PDF (accounts with `can_view_changes`)

Clerk accounts whose row in `catalog_clerk_access` has `can_view_changes = true` (Shivankur) see **Open full change log** in the download panel after signing in, or can go straight to `index.html#change-log`. The log view lists every entry, newest first, with period, type and comma search filters. Other accounts get 403 from these modes.

- **Download PDF**: the server builds the PDF (`api/_lib/change-log-pdf.js`, `pdfkit`, DejaVu Sans in `api/_lib/fonts/`) straight from Supabase. The browser never builds it. It is AES-256 encrypted with a random owner password that is not kept, so PDF apps allow printing and copying but not editing, annotating or page changes.
- Every PDF shows a **report ID** (`CL-<first entry>-<last entry>`) and a **fingerprint**, the SHA-256 hash of its last entry, which seals every entry before it. It also shows the result of a full chain check at the time it was made.
- **Verify a PDF** (bottom of the log view) checks a report ID and fingerprint against Supabase and can download the original again, rebuilt from the same entries. Any edited copy can be compared with it.

How the log is protected in Supabase (migration `catalog_changes_append_only_hash_chain`):

- `catalog_changes` is append-only. Triggers reject every UPDATE, DELETE and TRUNCATE, and the `service_role` key used by the sync and the website has no insert, update or delete rights on it. Only the logging trigger on `catalog_products` adds entries.
- Each entry's time is set by the database clock (`clock_timestamp()`), whatever the writer sends.
- Each entry stores `prev_hash` and `row_hash` = SHA-256 of the previous hash plus its own content. `select * from public.verify_catalog_changes();` recomputes the whole chain and reports the first broken entry, if any.
- Entry numbers can skip when a sync transaction is aborted. The chain, not the numbering, shows that nothing is missing.
- Limit: the Supabase project owner (database admin) could still drop the triggers. Keep owner access to the project restricted.

Change-log access is the `can_view_changes` column of `catalog_clerk_access` (see Sign-in below).

Run once in the Supabase SQL editor:

```sql
create table if not exists public.catalog_changes (
  id bigint generated always as identity primary key,
  changed_at timestamptz not null default now(),
  op text not null check (op in ('INSERT', 'UPDATE', 'DELETE')),
  product_id text not null,
  changed_fields text[] not null default '{}',
  old_row jsonb,
  new_row jsonb
);
create index if not exists catalog_changes_changed_at on public.catalog_changes (changed_at);
alter table public.catalog_changes enable row level security;
revoke all on public.catalog_changes from anon, authenticated;

create or replace function public.log_catalog_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare fields text[];
begin
  if tg_op = 'UPDATE' then
    select coalesce(array_agg(n.key order by n.key), '{}') into fields
    from jsonb_each(to_jsonb(new)) n
    where n.key <> 'sourceRow' and n.value is distinct from (to_jsonb(old) -> n.key);
    if coalesce(array_length(fields, 1), 0) = 0 then return new; end if;
    insert into public.catalog_changes (op, product_id, changed_fields, old_row, new_row)
    values ('UPDATE', new.id, fields, to_jsonb(old), to_jsonb(new));
    return new;
  elsif tg_op = 'INSERT' then
    insert into public.catalog_changes (op, product_id, new_row) values ('INSERT', new.id, to_jsonb(new));
    return new;
  else
    insert into public.catalog_changes (op, product_id, old_row) values ('DELETE', old.id, to_jsonb(old));
    return old;
  end if;
end $$;
revoke all on function public.log_catalog_change() from public, anon, authenticated;

drop trigger if exists catalog_products_change_log on public.catalog_products;
create trigger catalog_products_change_log
after insert or update or delete on public.catalog_products
for each row execute function public.log_catalog_change();
```

The Apps Script sync is unchanged. Its upsert fires this trigger for each new or changed product.

## Sign-in (Clerk)

The catalog download and the change log open only after signing in with **Clerk** (Clerk app "NB Loans Catalog", instance `superb-drake-706.clerk.accounts.dev`). The old shared ID/code login was removed from the site and the API; the table `public.catalog_download_access` is kept but no longer read.

- The site loads Clerk's script (`@clerk/ui` 1.44.3, then `clerk-js` 6.46.3; Clerk refuses sign-in from clerk-js 5) only when **Sign in** is pressed. The publishable key in `script.js` is public by design.
- The browser sends Clerk's short-lived session token. `api/_lib/clerk-session.js` checks it on the server: RS256 signature against Clerk's public keys (`/.well-known/jwks.json`, cached for an hour), issuer, expiry, and that it was issued on `nbloans-catalog*.vercel.app` or localhost. No Clerk secret key is needed, so nothing extra is set in Vercel.
- The account must then have an active row in `public.catalog_clerk_access` (RLS on, readable only by `service_role`):

```sql
create table public.catalog_clerk_access (
  id bigint generated always as identity primary key,
  clerk_user_id text not null unique,
  label text not null,
  can_view_changes boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
```

To give someone access:

1. Add them in the Clerk dashboard (Users → Create user, with their email). Sign-up is restricted, so nobody can create an account themselves.
2. Run in the Supabase SQL editor, with their Clerk user ID (`user_…`):

```sql
insert into public.catalog_clerk_access (clerk_user_id, label, can_view_changes)
values ('user_…', 'Name', false);   -- true to also open the full change log
```

While a browser is signed in, the header of the catalog and Vehicle Loans pages shows the account's email and a **Sign out** button (on phones, just the button). Sign out ends the Clerk session and reloads the page, so nothing unlocked stays open. Clerk sessions otherwise last up to 7 days (Clerk setting).

To remove access, set `active = false` on the row (or remove the user in Clerk). The Clerk instance is a development instance: it shows a "Development mode" badge and has usage limits. Move to a Clerk production instance (needs a custom domain) before wider use.

## Bank category (PSU / Private / NBFC)

The source of truth is the **Bank Category** tab of the Core Sheet (gid `1502145018`). The Apps Script sync (`syncCatalog`, every 5 minutes) reads it and mirrors it into `public.catalog_institution_classes`. It never writes to the sheet. `/api/catalog` attaches `institutionClass` to each product by institution name, matched ignoring case, spacing and punctuation.

- **Tab layout:** a header row with a name column (Institution / Bank / Lender) and a category column (Category / Class / Type). Category text maps as follows:
  - Public: public, PSU, PSB, government, nationalised.
  - Private: private, small finance bank, SFB, foreign.
  - NBFC: NBFC, HFC, housing finance, non-banking.
- **Bad tab data:** unknown category text, or one name with two categories, stops only the category sync, with no writes. The error is in the run log and in the Script Property `LAST_CATEGORY_SYNC_ERROR`. Products still sync.
- **Fallback:** a name missing from the tab, or no category data at all, is classified by the site's rules in `script.js` (`classifyInstitution`).
- **Table:** `catalog_institution_classes`, with columns `institution_key` (primary key), `institution_name`, `category_label`, `institution_class` (`Public`/`Private`/`NBFC`), `source_row` and `synced_at`. RLS is on; only `service_role` can read or write.

## Inspect deterrent

`deter.js` is loaded on every page (catalog, Vehicle Loans, Refer & Earn, referral tools). It blocks the right-click menu, F12, Ctrl/Cmd+Shift+I/J/C/K, Cmd+Option+I/J/C/U, Ctrl/Cmd+U (view source), Ctrl/Cmd+S and image dragging, shows a short "Inspecting this page is disabled." notice, and prints a warning in the console. Right-click and shortcuts still work inside text boxes, so copy and paste keep working.

It is a deterrent only: the browser menu or turning JavaScript off still reaches the developer tools. Real protection stays on the server (Clerk sign-in, API checks), and no secrets are in the page. Add `<script src="…/deter.js?v=…"></script>` to the `<head>` of any new page.

## Analytics

`analytics.js` runs on every page: catalog, Vehicle Loans, Refer & Earn and the referral tools. It loads the **Google Tag Manager** container `GTM-W3NJTTWH`, **only after the visitor accepts the consent banner**. Declining, or never answering, loads nothing and sets no analytics cookies. The choice is stored in the browser (`nb_analytics_consent`), and "Cookie settings" in the footer reopens the banner (on phones, at the end of the page). Advertising consent is always denied. Add `?analytics_debug=1` to a URL to log events in the console.

Set up inside GTM (no code change needed):
1. **GA4:** add a Google tag with your GA4 Measurement ID, firing on All Pages. Then add one GA4 Event tag with event name `{{Event}}`, firing on a Custom Event trigger matching the event names below. Add the parameters you want as Data Layer Variables (`catalog`, `view`, `layout`, `to`, `control`, `filter`, `value`, `product`, `item`, `bank`, `result`, `search_term`, `page_type`, `device_layout`).
2. **Heatmaps (Hotjar):** add a *Hotjar Tracking Code* tag with your Hotjar Site ID, firing on All Pages. Alternatively, set `HOTJAR_SITE_ID` in `analytics.js` instead of using GTM, but not both. `analytics.js` forwards every event below to Hotjar (`hj('event', …)`), so heatmaps and recordings can be filtered by them. If you switch to another tool, update `TOOLS_LABEL`, which the consent banner shows.
3. In GA4 → Admin → Custom definitions, register the same parameters as event-scoped dimensions.
5. **Separate pages for catalog views.** NoBroker / 3rd Party and Codes / Payouts share one URL. `analytics.js` reports each combination as its own page: `/nobroker/codes`, `/nobroker/payouts`, `/third-party/codes` and `/third-party/payouts`.
   - Contentsquare: `setPath` / `trackPageview`.
   - Hotjar: `hj('stateChange')`.
   - GA4: a `virtual_page_view` data-layer event (`page_path`, `page_location`, `page_title`). In GTM, add a GA4 Event tag named `page_view` with those three parameters, firing on Custom Event `virtual_page_view`.
   The first view of the catalog is the normal page view of `/`, which shows NoBroker / Codes. List/Grid changes are not new pages. Vehicle Loans and the Refer pages already have their own URLs.
4. **Contentsquare** loads directly from `analytics.js` (`CONTENTSQUARE_TAG_ID = '51165f6ae3411'`, script `t.contentsquare.net/uxa/51165f6ae3411.js`), also only after consent. Do not add it in GTM as well. Every event is sent as a Contentsquare page event (`trackPageEvent`). Forms, search boxes and the unlock dialog carry `data-cs-mask`.

Leave `GA4_MEASUREMENT_ID` empty while GTM is used, or GA4 would count everything twice.

Events (pushed to the data layer as `{event: name, ...details}`):

| Event | When |
|---|---|
| `catalog_switch` | NoBroker / 3rd Party / Vehicle tab (`to`) |
| `view_switch` | Code Catalog / Payouts in the header (`to`) |
| `layout_switch` | List / Grid (`to`, `control`: toolbar or dock) |
| `filter_change` | Product, payment basis, city or bank dropdown (`filter`, `value`) |
| `product_shortcut` | Round product shortcut on phones (`product`) |
| `search` | Search after typing pauses (`search_term`, `terms`, `results`, `box`) |
| `card_expand` | Show more / Show less (`bank`, `action`) |
| `payout_conditions_open` | Payout Conditions on a card (`bank`) |
| `download_click`, `download_unlock` (`result`), `download_pdf` | PDF download steps |
| `bottom_nav` (`item`), `back_to_top`, `filters_reset`, `selection` | Phone bar and other controls |
| `referral_submit`, `vh_otp_request`, `vh_otp_request_result`, `vh_otp_verify`, `vh_otp_verify_result`, `vh_creative_download`, `refer_nav` | Refer & Earn |
| `tools_tab`, `utm_build`, `utm_copy`, `utm_to_qr`, `utm_bulk_preview`, `utm_bulk_download`, `qr_generate`, `qr_download` (`format`) | Referral tools |
| `outbound_click`, `refer_link_click`, `back_to_catalog`, `consent` | As named |

Only real taps and clicks are counted. Controls that drive other controls do not double-count. Typed values are never sent, apart from catalog search terms. Forms, search boxes and the unlock dialog carry `data-hj-suppress`, `data-cs-mask` and `data-clarity-mask`, so their contents never appear in recordings.

CTRs: in GA4 → Explore, divide an event's count by `page_view` for the same page and period. For example, `download_click` ÷ page views is the download CTR. Clarity's click heatmaps show where people click.

## Status labels

Only Upcoming Banks and PAYOUTS APPLICABLE ONLY FOR 100% FULFILMENT IN METRO CITIES are retained as catalog status labels. Product values, payment modes, filters and functional error messages remain.

