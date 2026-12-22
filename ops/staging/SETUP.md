# Setting up the staging server

One-time setup of `staging.vancouverluxuryrentals.com`. Asana: [VLR - Set up a staging environment](https://app.asana.com/1/434348667841725/project/1215564525763108/task/1221536685919319).

Staging is a copy of production's layout (`/opt/vlr/app`, `vlr.service`, `/etc/vlr/env`, port 80), so `deploy.sh` runs there unchanged. What makes it staging is its env file: its own bucket, email and the daily job off, a placeholder Mailgun key. Its data comes from `ops/staging/refresh-data.sh` (see [README.md](README.md)): production's latest backup with personal data masked.

Order: AWS (§1), server (§2), Cloudflare (§3), data (§4), checks (§5), docs (§6).

## 1. AWS (console, us-west-2, VLR's account)

**Bucket `vlr-staging`**
- Turn versioning on.
- Under Block public access, turn off only the two *bucket policy* settings and leave the ACL ones on.
- Add this bucket policy. The site serves photos, forms and team pictures from unsigned URLs, so without it every image returns 403:
  ```json
  { "Version": "2012-10-17", "Statement": [
    { "Effect": "Allow", "Principal": "*", "Action": "s3:GetObject", "Resource": "arn:aws:s3:::vlr-staging/*" } ] }
  ```

**IAM user `vlr-staging-web`**: the staging site's key. It can only reach the staging bucket:
```json
{ "Version": "2012-10-17", "Statement": [
  { "Effect": "Allow", "Action": "s3:ListBucket", "Resource": "arn:aws:s3:::vlr-staging" },
  { "Effect": "Allow", "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"], "Resource": "arn:aws:s3:::vlr-staging/*" } ] }
```

**IAM user `vlr-staging-sync`**: the refresh key, with the policy in [README.md § Credentials](README.md#credentials) (`STAGING_BUCKET` = `vlr-staging`). It can read the backups and the live photos, write only the staging bucket, and delete nothing.

Create an access key for each user and store both in the password manager.

**EC2 instance `vlr-staging-2026`**
- Ubuntu 24.04 (the same as production), t4g.small (ARM), 20 GiB gp3, encrypted. Approved by the client 2026-12-21, about US$18 a month always on.
- New key pair `vlr-staging-2026` (the old vendor already has one named `vlr-staging`). Don't reuse production's.
- Security group `vlr-staging-2026`:
  - SSH (22) from anywhere, the same as production. Key-only: §2 turns off password and root logins and adds fail2ban.
  - HTTP (80) only from [Cloudflare's IPv4 ranges](https://www.cloudflare.com/ips-v4). Anything else could reach the site directly and skip Cloudflare.
- An Elastic IP, so the DNS record survives a stop and start.

## 2. Server

SSH in as `ubuntu`:

```bash
sudo apt-get update && sudo apt-get -y upgrade

# SSH is open to any address, so allow key logins only, and ban repeat failures
printf "PasswordAuthentication no\nKbdInteractiveAuthentication no\nPermitRootLogin no\nPubkeyAuthentication yes\n" \
  | sudo tee /etc/ssh/sshd_config.d/00-vlr-hardening.conf
sudo sshd -t && sudo systemctl reload ssh
sudo apt-get install -y fail2ban
printf "[sshd]\nenabled = true\nmaxretry = 5\nbantime = 1h\nfindtime = 10m\n" | sudo tee /etc/fail2ban/jail.d/sshd.local
sudo systemctl enable --now fail2ban && sudo systemctl restart fail2ban

# Node 24 (production runs 24)
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt-get install -y nodejs

# MongoDB 8.0 (with mongosh and the database tools the refresh needs)
curl -fsSL https://www.mongodb.org/static/pgp/server-8.0.asc | sudo gpg --dearmor -o /usr/share/keyrings/mongodb-server-8.0.gpg
echo "deb [ arch=amd64,arm64 signed-by=/usr/share/keyrings/mongodb-server-8.0.gpg ] https://repo.mongodb.org/apt/ubuntu noble/mongodb-org/8.0 multiverse" \
  | sudo tee /etc/apt/sources.list.d/mongodb-org-8.0.list
sudo apt-get update && sudo apt-get install -y mongodb-org
sudo systemctl enable --now mongod

# The user the site runs as (vlr.service: User=vlr)
sudo useradd --system --home-dir /opt/vlr --shell /usr/sbin/nologin vlr
```

**`/etc/vlr/env`** (root:vlr, mode 640). This file is what makes the box staging:

```
NODE_ENV=production
MONGO_URL=mongodb://127.0.0.1:27017/VLR
SESSION_SECRET=<new: openssl rand -hex 32; never production's>
MAILGUN_API_KEY=staging-disabled
AWS_ACCESS_KEY_ID=<vlr-staging-web>
AWS_SECRET_ACCESS_KEY=<vlr-staging-web>
AWS_REGION=us-west-2
S3_BUCKET=vlr-staging
ENABLE_EMAIL=false
ENABLE_DAILY_JOB=false
```

- `deploy.sh` requires every key to be non-empty. The Mailgun placeholder is never used, because `ENABLE_EMAIL=false` means nothing is sent.
- Never copy production's values in. In particular, the production Mailgun key plus a mistyped switch would send real email.

**`/etc/vlr/staging-sync.env`** (root:root, mode 600): the `vlr-staging-sync` key, used only by the refresh script:

```
AWS_ACCESS_KEY_ID=<vlr-staging-sync>
AWS_SECRET_ACCESS_KEY=<vlr-staging-sync>
AWS_REGION=us-west-2
```

```bash
sudo install -d -m 755 /etc/vlr
sudo install -m 640 -o root -g vlr /dev/null /etc/vlr/env            # then fill it in: sudo nano /etc/vlr/env
sudo install -m 600 -o root -g root /dev/null /etc/vlr/staging-sync.env
```

**Code and first deploy.** Give the server its own read-only deploy key on `methodmetric/vlr`. Don't reuse production's.

```bash
ssh-keygen -t ed25519 -N '' -C vlr-staging-deploy -f ~/.ssh/id_ed25519
cat ~/.ssh/id_ed25519.pub      # add on GitHub: repo Settings > Deploy keys, read-only, "vlr-staging"
git clone git@github.com:methodmetric/vlr.git ~/vlr
cd ~/vlr && ./deploy.sh main
```

`deploy.sh` checks `/etc/vlr/env`, installs `vlr.service`, and waits for `http://localhost/` to return 200. With an empty database the homepage works but shows no listings until §4.

**Not on staging:** don't install `ops/db-backup` (the timer that uploads to `s3://vlr-backup`). Staging's database is disposable and can be rebuilt with §4, and that bucket holds production's backups.

## 3. Cloudflare and the password (VLR's Cloudflare account, `administrator@vlr.ca`)

1. **DNS:** add `A` `staging` → the Elastic IP, **proxied** (orange cloud). The live zone is the one on nameservers `jill` and `dion`; if a record doesn't resolve (`dig staging.vancouverluxuryrentals.com @jill.ns.cloudflare.com`), you're editing another copy of the zone.
2. **Password:** we don't use Cloudflare Access (it needs Zero Trust and billing details in VLR's account). The site asks for a shared login instead (`lib/stagingGate.js`). Store the login in the password manager as "VLR staging site login", then add one line to `/etc/vlr/env`:
   ```
   STAGING_BASIC_AUTH=<user>:<password>
   ```
   No quotes or backslashes; spaces in the password are fine. Then `sudo systemctl restart vlr`. Every page now asks for the login and tells search engines not to index it. Requests from the server itself skip it, so `deploy.sh`'s health check still passes.
3. Check: `https://staging.vancouverluxuryrentals.com` asks for the login, then shows the site.

The site won't redirect this host: `config/production.js` only redirects the bare domain. Every page's canonical link points at `www`, which is what we want if anything is ever cached.

## 4. Data

On the server, from `~/vlr`. Choose the staging admin password and keep it in the password manager. The refresh gives every admin this password, and they log in with their usual email.

```bash
STAGING_ADMIN_PASSWORD='…' ops/staging/refresh-data.sh            # dry run: masks and verifies, copies nothing
STAGING_ADMIN_PASSWORD='…' ops/staging/refresh-data.sh --apply
```

The first dry run is also the first real test of the S3 download and photo copy. If verification lists leftover addresses, add a rule to `lib/stagingScrub.js` (with a test) instead of allowing the domain. Re-run `--apply` whenever staging should catch up with production.

## 5. Checks

- `sudo journalctl -u vlr -n 30` shows `ENABLE_EMAIL="false" -> OFF` and `ENABLE_DAILY_JOB="false" -> OFF`.
- Homepage, `/properties`, a listing with photos, `/tenants/forms`, the team page: the photo URLs point at `vlr-staging`.
- `/VLR-admin` login with your email and the staging password. Save a listing photo, then check it landed in `vlr-staging`, not the live bucket.
- Submit a viewing request: `/opt/vlr/app/log/app.log` (not the journal) logs `Email disabled … not sent` for the tenant and the agent email.
- Without the login, `curl -I https://staging.vancouverluxuryrentals.com/` returns 401 with `X-Robots-Tag: noindex`. `curl -I http://<elastic ip>/` from your own machine times out, because the security group only admits Cloudflare.

## Turning staging off and on

The client approved it always on (2026-12-21), but stop it when nobody is testing. Stopping keeps the disk, the data and the Elastic IP, so DNS and Cloudflare need nothing.

- **Console:** EC2 → Instances → `vlr-staging-2026` → Instance state → Stop (or Start).
- **CloudShell:** `aws ec2 stop-instances --instance-ids i-090a83459e832e322` (or `start-instances`).

After a start, `mongod` and `vlr.service` come up on their own; give it a minute. While stopped it still costs about US$5 a month (the disk and the Elastic IP) instead of about US$18.

## 6. Record it

In `docs/TAKEOVER.md` §4:
- Add `vlr-staging-2026` to the server table, with its instance ID, Elastic IP and SSH access.
- Fill in the date the staging setup was done.

Then complete the AWS, Cloudflare and Deploy subtasks in Asana.
