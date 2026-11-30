-- GST states and union territories as data (docs/design/adaptability.md §4.1, D-ADAPT-5; R3-14).
--
-- 1. `tax.gst.states`, a statutory key, has no silent default (configuration.md C6): it is seeded
--    here as an active row, made and activated by `system`, cited, in force from the GST appointed
--    day so every record the platform has made is covered. It holds the 36 codes in use, 97 (Other
--    Territory), 96 (Foreign Country) and 25 (Daman and Diu) kept as a legacy code of 26 since the
--    2020 merger. `@platform/contracts/gst-states` is this row's snapshot; a test holds them equal.
--    Finance changes the list as dated, two-person rows, or a rule pack carries it after the CA's
--    review (R3-14's owner input; R3-19's `gst_states` family).
-- 2. `network_brand_authorisations_ck` counted today's list (`between 1 and 38`): an authorisation
--    names at least one state, and which codes exist is the list in force, checked by the service
--    (§4.1, §7). The new check only widens the old one, so every row already there passes it.
INSERT INTO config_values
  (id, key, scope, value, valid_from, status, approval, citation, note, created_by, created_at, activated_by, activated_at)
VALUES
  ('cfv_0000000000000000000R314001', 'tax.gst.states', 'default', '[
     {"code": "01", "name": "Jammu and Kashmir", "kind": "ut", "gstinPrefix": "01", "addressCode": "JK"},
     {"code": "02", "name": "Himachal Pradesh", "kind": "state", "gstinPrefix": "02", "addressCode": "HP"},
     {"code": "03", "name": "Punjab", "kind": "state", "gstinPrefix": "03", "addressCode": "PB"},
     {"code": "04", "name": "Chandigarh", "kind": "ut", "gstinPrefix": "04", "addressCode": "CH"},
     {"code": "05", "name": "Uttarakhand", "kind": "state", "gstinPrefix": "05", "addressCode": "UT"},
     {"code": "06", "name": "Haryana", "kind": "state", "gstinPrefix": "06", "addressCode": "HR"},
     {"code": "07", "name": "Delhi", "kind": "ut", "gstinPrefix": "07", "addressCode": "DL"},
     {"code": "08", "name": "Rajasthan", "kind": "state", "gstinPrefix": "08", "addressCode": "RJ"},
     {"code": "09", "name": "Uttar Pradesh", "kind": "state", "gstinPrefix": "09", "addressCode": "UP"},
     {"code": "10", "name": "Bihar", "kind": "state", "gstinPrefix": "10", "addressCode": "BR"},
     {"code": "11", "name": "Sikkim", "kind": "state", "gstinPrefix": "11", "addressCode": "SK"},
     {"code": "12", "name": "Arunachal Pradesh", "kind": "state", "gstinPrefix": "12", "addressCode": "AR"},
     {"code": "13", "name": "Nagaland", "kind": "state", "gstinPrefix": "13", "addressCode": "NL"},
     {"code": "14", "name": "Manipur", "kind": "state", "gstinPrefix": "14", "addressCode": "MN"},
     {"code": "15", "name": "Mizoram", "kind": "state", "gstinPrefix": "15", "addressCode": "MZ"},
     {"code": "16", "name": "Tripura", "kind": "state", "gstinPrefix": "16", "addressCode": "TR"},
     {"code": "17", "name": "Meghalaya", "kind": "state", "gstinPrefix": "17", "addressCode": "ML"},
     {"code": "18", "name": "Assam", "kind": "state", "gstinPrefix": "18", "addressCode": "AS"},
     {"code": "19", "name": "West Bengal", "kind": "state", "gstinPrefix": "19", "addressCode": "WB"},
     {"code": "20", "name": "Jharkhand", "kind": "state", "gstinPrefix": "20", "addressCode": "JH"},
     {"code": "21", "name": "Odisha", "kind": "state", "gstinPrefix": "21", "addressCode": "OR"},
     {"code": "22", "name": "Chhattisgarh", "kind": "state", "gstinPrefix": "22", "addressCode": "CT"},
     {"code": "23", "name": "Madhya Pradesh", "kind": "state", "gstinPrefix": "23", "addressCode": "MP"},
     {"code": "24", "name": "Gujarat", "kind": "state", "gstinPrefix": "24", "addressCode": "GJ"},
     {"code": "25", "name": "Daman and Diu", "kind": "ut", "gstinPrefix": "25", "legacyOf": "26"},
     {"code": "26", "name": "Dadra and Nagar Haveli and Daman and Diu", "kind": "ut", "gstinPrefix": "26", "addressCode": "DH"},
     {"code": "27", "name": "Maharashtra", "kind": "state", "gstinPrefix": "27", "addressCode": "MH"},
     {"code": "29", "name": "Karnataka", "kind": "state", "gstinPrefix": "29", "addressCode": "KA"},
     {"code": "30", "name": "Goa", "kind": "state", "gstinPrefix": "30", "addressCode": "GA"},
     {"code": "31", "name": "Lakshadweep", "kind": "ut", "gstinPrefix": "31", "addressCode": "LD"},
     {"code": "32", "name": "Kerala", "kind": "state", "gstinPrefix": "32", "addressCode": "KL"},
     {"code": "33", "name": "Tamil Nadu", "kind": "state", "gstinPrefix": "33", "addressCode": "TN"},
     {"code": "34", "name": "Puducherry", "kind": "ut", "gstinPrefix": "34", "addressCode": "PY"},
     {"code": "35", "name": "Andaman and Nicobar Islands", "kind": "ut", "gstinPrefix": "35", "addressCode": "AN"},
     {"code": "36", "name": "Telangana", "kind": "state", "gstinPrefix": "36", "addressCode": "TG"},
     {"code": "37", "name": "Andhra Pradesh", "kind": "state", "gstinPrefix": "37", "addressCode": "AP"},
     {"code": "38", "name": "Ladakh", "kind": "ut", "gstinPrefix": "38", "addressCode": "LA"},
     {"code": "96", "name": "Foreign Country", "kind": "foreign"},
     {"code": "97", "name": "Other Territory", "kind": "other_territory", "gstinPrefix": "97"}
   ]',
    '2017-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (R3-14), pending CA review: the State Code list of the GST portal (GSTIN structure, CGST Rules 2017 r.10(1) and Form GST REG-06), with 97 Other Territory and 96 Foreign Country as places of supply (IGST Act 2017 s.2(6), s.13) and 25 Daman and Diu merged into 26 from 26-01-2020 (the Dadra and Nagar Haveli and Daman and Diu (Merger of Union territories) Act 2019).',
    'Was pricing/gst-states.ts, contracts cities.ts, Identity addresses.ts, web forms.ts and the apps'' copies (configuration-inventory.md §26 defect 5).',
    'system', now(), 'system', now());
--> statement-breakpoint
-- Running instances reload the register (C9).
INSERT INTO config_revision (id, revision) VALUES (1, 1)
  ON CONFLICT (id) DO UPDATE SET revision = config_revision.revision + 1;
--> statement-breakpoint
ALTER TABLE "network_brand_authorisations" DROP CONSTRAINT "network_brand_authorisations_ck";--> statement-breakpoint
ALTER TABLE "network_brand_authorisations" ADD CONSTRAINT "network_brand_authorisations_ck" CHECK ("network_brand_authorisations"."role" in ('distributor', 'dealer') and "network_brand_authorisations"."status" in ('active', 'revoked') and cardinality("network_brand_authorisations"."state_codes") >= 1 and ("network_brand_authorisations"."role" = 'dealer' or "network_brand_authorisations"."tier" is null) and (("network_brand_authorisations"."status" = 'revoked') = ("network_brand_authorisations"."revoked_at" is not null)));
