# Staging data refresh

`refresh-data.sh` replaces the staging server's database and photos with a copy of production, with personal data masked. Asana: [VLR - Set up a staging environment](https://app.asana.com/1/434348667841725/project/1215564525763108/task/1221536685919319).

Setting up the staging server itself (AWS, Cloudflare, first deploy): [SETUP.md](SETUP.md).

It runs **on the staging server only**, from its git checkout after `npm ci`, as `ubuntu`:

```bash
STAGING_ADMIN_PASSWORD='…' ops/staging/refresh-data.sh            # dry run: download, mask, verify, count photos
STAGING_ADMIN_PASSWORD='…' ops/staging/refresh-data.sh --apply    # also replace the staging DB and copy photos
```

Needs `mongod`, `mongorestore`, `mongodump`, `mongosh` and `node` on the server. No AWS CLI.

## What it does

1. **Refuses unless this is a staging server.** `/etc/vlr/env` must have `ENABLE_EMAIL=false`, `ENABLE_DAILY_JOB=false`, an `S3_BUCKET` other than `vancouverluxuryrental.com` and `vlr-backup`, and a `MONGO_URL` on localhost. Production has neither switch set to `false`, so it can never run there.
2. **Downloads the newest dump** from `s3://vlr-backup/mongodump/vlr-prod-2026/` (`fetch-latest-dump.js`) into a private temp folder.
3. **Restores it into a throwaway `mongod`** (127.0.0.1:27098, its own temp folder), deletes the downloaded file, and marks that database as a throwaway restore. `scrub.js` refuses any database without that mark. The throwaway `mongod` requires a login with a random password, so other local users can't read the unmasked data. The password stays out of command arguments, which `ps` shows. `LOCAL_DUMP=<file>` uses a dump already on the machine instead of downloading one.
4. **Masks** (`scrub.js`, rules in `lib/stagingScrub.js`):
   - Only the collections that have a model in `models/` are kept. Everything else (the `sessions` store, vendor leftovers) is dropped and listed in the output.
   - `users`, `schedules` (viewing requests) and `leads` (owner leads): names become `Test User/Viewer/Owner <id>`, emails `…@staging.invalid`, and phones, messages, comments, credit-card fields and the lead's property address (`location`) are blanked.
   - `admins`: names and emails stay, because listings are matched to agents by admin name and staff log in with their email. Every password is replaced with `STAGING_ADMIN_PASSWORD`, so production hashes never leave production.
   - `pageseos.updatedBy` is blanked. `meetteams` (the public team page) is kept as is.
5. **Verifies** every string in every kept document. Any email address that isn't `@staging.invalid`, one of the business's own domains or a staff address **fails the run before anything is copied**. The output shows only the collection, the document id and the domain, never the address.
6. **Dry run stops here**, after counting the photos it would copy.
7. With `--apply`: replaces the staging database's collections with the masked ones (`mongorestore --drop`), checks that every collection's document count matches the masked copy (`compare-counts.js`), runs `Scripts/seed_showrooms.js`, and copies photos server-side (`copy-photos.js`) for every property, whatever its status, and the showroom lists, plus `team/` and `uploadForms/`, so a tester can set any listing to Available and see its photos. Objects already copied with the same size are skipped, so only the first run copies everything.
8. **Cleans up** on exit, even after a failure: both temp folders are deleted and the throwaway `mongod` is stopped.

If verification fails on real data, look at the listed collection and ids. Free text such as listing `details` may hold an owner's email. Add a rule to `lib/stagingScrub.js` (with a test) rather than allowing the domain.

## Credentials

The app key on staging (`/etc/vlr/env`) must only reach the staging bucket. The refresh uses a separate key, the `vlr-staging-sync` IAM user, in `/etc/vlr/staging-sync.env` (root-owned, mode 600):

```
AWS_ACCESS_KEY_ID=…
AWS_SECRET_ACCESS_KEY=…
AWS_REGION=us-west-2
```

Its policy (read the backups and live photos, write only the staging bucket; replace `STAGING_BUCKET`):

```json
{
  "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow", "Action": "s3:ListBucket", "Resource": "arn:aws:s3:::vlr-backup",
      "Condition": { "StringLike": { "s3:prefix": "mongodump/vlr-prod-2026/*" } } },
    { "Effect": "Allow", "Action": "s3:GetObject", "Resource": "arn:aws:s3:::vlr-backup/mongodump/vlr-prod-2026/*" },
    { "Effect": "Allow", "Action": "s3:ListBucket", "Resource": "arn:aws:s3:::vancouverluxuryrental.com" },
    { "Effect": "Allow", "Action": "s3:GetObject", "Resource": "arn:aws:s3:::vancouverluxuryrental.com/*" },
    { "Effect": "Allow", "Action": "s3:ListBucket", "Resource": "arn:aws:s3:::STAGING_BUCKET" },
    { "Effect": "Allow", "Action": ["s3:GetObject", "s3:PutObject"], "Resource": "arn:aws:s3:::STAGING_BUCKET/*" }
  ]
}
```

No delete permissions anywhere. The unmasked dump is personal data under BC's PIPA: this key is the only way it reaches the staging server, and the script deletes it within the run.

## Tests

- `test/unit/stagingScrub.test.js` covers the masking rules, leak detection, the staging-only check and photo selection. It also checks that the allowlist matches `models/` exactly, so a new model can't be skipped without failing the tests.
- End to end (2026-12-15, Docker, synthetic data): a fake production database with personal data in every collection, plus `sessions` and an unknown collection, was dumped, restored into a throwaway `mongod`, masked and copied to a staging database. None of the 17 seeded personal values survived, sessions and the unknown collection were excluded, and the unique index on `users.email` was kept. A listing whose description held an owner's email failed verification and nothing was copied.
- `refresh-data.sh` itself (2026-12-15) in an Ubuntu 24.04 container set up like the staging box (`ubuntu` with sudo, MongoDB 8, no `MONGO_URL` line), using `LOCAL_DUMP`:
  - It refused with production values in `/etc/vlr/env`.
  - The dry run masked and verified, and left staging untouched.
  - `--apply` replaced the staging collections, passed the count check, seeded the showrooms and left staging's own `sessions` in place. None of 16 seeded personal values survived.
  - Both temp folders and the throwaway `mongod` were gone after every run, including failed ones.
- **Not yet run:** the S3 download and the photo copy (the container had no real keys; AWS rejected the fake ones at that step). Run the dry run on the server first.
