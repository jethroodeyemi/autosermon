-- Guards for hand edits to PlanTier, and the four tiers as the code had them.
--
-- Kept out of the table's own migration on purpose: a database whose PlanTier
-- table came from `prisma db push` (production's does) is given just this
-- file, from web/:
--
--   npx prisma db execute --file prisma/migrations/20261018120100_plan_tier_guards/migration.sql --url <database>
--
-- It runs once. A second run fails at its first statement and changes
-- nothing. The tiers are inserted only where absent, so rows that
-- `prisma db seed` already wrote (the same four), or that the owner has
-- edited, stay as they are.
--
-- Switch a tier off, and back on:
--
--   UPDATE "PlanTier" SET active = false WHERE id = 'scale';
--   UPDATE "PlanTier" SET active = true WHERE id = 'scale';
--
-- Churches already on a tier that is switched off keep it and keep renewing.
-- Checkout stops selling it at once, but Stripe's customer portal lets a
-- paying church switch to any plan its own settings list: while a tier is
-- off, also take its prices off the portal's products (Stripe Dashboard,
-- Settings, Billing, Customer portal), and put them back when it is on.
--
-- Change a price: run `node scripts/stripe-setup.mjs` first, which tags each
-- price with its tier, so churches still billed on the old price keep their
-- plan once its lookup key has moved. Then create the new price in Stripe,
-- move the tier's lookup key onto it (Stripe's transfer_lookup_key), and
-- update priceMonthly or priceYearly here. Checkout compares the two and
-- refuses while they differ, so nobody is charged a figure the page did not
-- show. Churches already paying stay on their old price in Stripe, but their
-- workspace shows the row's new figure.

-- Prisma does not model CHECK constraints, so these cause no schema drift.
-- The site checks the rest (web/src/lib/plan-rules.ts) and stops offering a
-- row it cannot use instead of failing.

-- An id the site, Stripe's metadata and the desktop app can all carry.
ALTER TABLE "PlanTier" ADD CONSTRAINT "PlanTier_id_check" CHECK ("id" ~ '^[a-z][a-z0-9-]{0,31}$');

-- Every account falls back to Free, so it is always on, never quoted and never charged.
ALTER TABLE "PlanTier" ADD CONSTRAINT "PlanTier_free_check" CHECK (
    "id" <> 'free' OR (
        "active" AND NOT "quoted" AND "priceMonthly" = 0 AND "priceYearly" IS NULL
        AND "stripeLookupMonthly" IS NULL AND "stripeLookupYearly" IS NULL
    )
);

-- A quoted tier is agreed in conversation, never bought through Checkout.
ALTER TABLE "PlanTier" ADD CONSTRAINT "PlanTier_quoted_check" CHECK (
    NOT "quoted" OR ("stripeLookupMonthly" IS NULL AND "stripeLookupYearly" IS NULL)
);

-- Subscription.plan can only record free, standard or pro, so a church that
-- paid for any other tier would be written down as Free. Until Subscription
-- carries a tier's id (drop this then), any other tier is quoted.
ALTER TABLE "PlanTier" ADD CONSTRAINT "PlanTier_billable_check" CHECK (
    "quoted" OR "id" IN ('free', 'standard', 'pro')
);

ALTER TABLE "PlanTier" ADD CONSTRAINT "PlanTier_amounts_check" CHECK (
    "priceMonthly" >= 0 AND ("priceYearly" IS NULL OR "priceYearly" >= 0)
    AND "devices" >= 0 AND "aiCredits" >= 0 AND "cloudMinutes" >= 0
);

ALTER TABLE "PlanTier" ADD CONSTRAINT "PlanTier_currency_check" CHECK ("currency" ~ '^[a-z]{3}$');

ALTER TABLE "PlanTier" ADD CONSTRAINT "PlanTier_content_check" CHECK (
    btrim("name") <> '' AND "features" IS NOT NULL AND jsonb_typeof("bullets") = 'array'
);

-- Seed: today's four tiers, the same as web/src/lib/plan-seed.ts (a test holds
-- the two equal). Money in cents; a yearly price is the whole year. A bullet
-- tagged "cloud" is shown "(coming soon)" while that half of Cloud is not live.
INSERT INTO "PlanTier" ("id", "name", "blurb", "sortOrder", "active", "quoted", "featured", "priceMonthly", "priceYearly", "currency", "stripeLookupMonthly", "stripeLookupYearly", "devices", "aiCredits", "creditPeriod", "cloudMinutes", "minutePeriod", "features", "bullets", "updatedAt") VALUES
  ('free', 'Free', 'Everything that runs on your own computer. No account needed.', 0, true, false, false,
   0, NULL, 'usd', NULL, NULL,
   1, 200, 'WEEK', 120, 'LIFETIME',
   ARRAY['cloudTranscription'],
   '[{"text": "Live transcription, offline"},
     {"text": "Verses on screen as they are read"},
     {"text": "Songs followed line by line"},
     {"text": "Order of service run automatically"},
     {"text": "Slides, lyrics, media and timers on every screen"},
     {"text": "Stage screens, looks, props and messages"},
     {"text": "Live streaming, ATEM control and automatic camera switching"},
     {"text": "Video and audio recording"},
     {"text": "ProPresenter and PowerPoint import"},
     {"text": "Hotkeys, MIDI, a phone remote and an HTTP API"},
     {"text": "AI search, notes, slides, schedule photos and assistant"},
     {"text": "1 signed-in device"},
     {"text": "Cloud transcription, 2 hours", "cloud": "transcription"},
     {"text": "200 AI credits / week with a free account", "cloud": "ai"},
     {"text": "Your own AI key uses no credits"}]',
   CURRENT_TIMESTAMP),
  ('standard', 'Standard', 'Adds the browser display and ProPresenter output.', 1, true, false, true,
   1400, 15600, 'usd', 'autosermon_standard_monthly', 'autosermon_standard_yearly',
   2, 15000, 'MONTH', 1800, 'MONTH',
   ARRAY['cloudTranscription', 'proPresenter', 'webOutput'],
   '[{"text": "Everything in Free"},
     {"text": "2 signed-in devices"},
     {"text": "Web output for browsers, OBS and vMix"},
     {"text": "ProPresenter output: what is on screen, shown in ProPresenter"},
     {"text": "Cloud transcription, 30 hours / month", "cloud": "transcription"},
     {"text": "15,000 AI credits / month", "cloud": "ai"}]',
   CURRENT_TIMESTAMP),
  ('pro', 'Pro', 'Adds 4K slide images and the service summary export.', 2, true, false, false,
   3000, 32400, 'usd', 'autosermon_pro_monthly', 'autosermon_pro_yearly',
   3, 40000, 'MONTH', 3600, 'MONTH',
   ARRAY['cloudTranscription', 'proPresenter', 'webOutput', 'aiImagesHd', 'recapSlides', 'advancedExport'],
   '[{"text": "Everything in Standard"},
     {"text": "3 signed-in devices"},
     {"text": "4K slide image export"},
     {"text": "Service summary export: outline, quotes, scripture and transcript"},
     {"text": "Sermon recap slides on AutoSermon Cloud"},
     {"text": "Cloud transcription, 60 hours / month", "cloud": "transcription"},
     {"text": "40,000 AI credits / month", "cloud": "ai"}]',
   CURRENT_TIMESTAMP),
  ('scale', 'Scale', 'For more than three signed-in devices. Priced with you.', 3, true, true, false,
   0, NULL, 'usd', NULL, NULL,
   3, 40000, 'MONTH', 3600, 'MONTH',
   ARRAY['cloudTranscription', 'proPresenter', 'webOutput', 'aiImagesHd', 'recapSlides', 'advancedExport'],
   '[{"text": "Everything in Pro"},
     {"text": "More than three signed-in devices"},
     {"text": "Custom allowances"},
     {"text": "Priority support"}]',
   CURRENT_TIMESTAMP)
ON CONFLICT ("id") DO NOTHING;
