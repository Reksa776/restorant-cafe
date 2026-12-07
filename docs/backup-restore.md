# Backup & Restore (DB + uploads + WhatsApp session)

Scripts:

- `scripts/backup.sh` — MySQL dump + product/branding/avatar uploads + the
  Baileys session directory, checksummed into one `.tar.gz`.
- `scripts/restore.sh` — verifies checksums, then restores DB and files.

Both read exported env vars first, then the project `.env`. They never print
`DATABASE_URL` or a password.

## What is included

| Item | Source | In archive |
|---|---|---|
| MySQL database | `DATABASE_URL` | `db.sql.gz` |
| Product images | `PRODUCT_UPLOAD_DIR` (default `uploads/products`) | `files/products/` |
| Branding logos | `BRANDING_UPLOAD_DIR` (default `uploads/branding`) | `files/branding/` |
| Staff avatars | `AVATAR_UPLOAD_DIR` (default `uploads/avatars`) | `files/avatars/` |
| WhatsApp session | `WHATSAPP_SESSION_DIR` / legacy `WHATSAPP_SESSION_PATH` | `files/whatsapp-session/` |
| Integrity | — | `manifest.sha256` |

The WhatsApp session contains live credentials. Treat the archive as a secret
and store it encrypted (e.g. an encrypted volume or `age`/GPG).

## Daily backup

```bash
cd ~/restorant-cafe
BACKUP_DIR=/var/backups/restorant-cafe ./scripts/backup.sh
```

Crontab example (02:15 daily):

```cron
15 2 * * * cd /home/USER/restorant-cafe && BACKUP_DIR=/var/backups/restorant-cafe ./scripts/backup.sh >> logs/backup.log 2>&1
```

Options:

```bash
./scripts/backup.sh --no-db      # files only
./scripts/backup.sh --no-files   # DB only
```

## Restore drill (no writes)

Always verify an archive before relying on it:

```bash
./scripts/restore.sh --dry-run /var/backups/restorant-cafe/resto-backup-YYYYmmdd-HHMMSS.tar.gz
```

This extracts to a temp dir, runs `sha256sum -c manifest.sha256`, and prints
the target paths. Nothing is written.

## Real restore

1. Stop the app so open connections cannot write during the import:

   ```bash
   pm2 stop restorant-cafe
   ```

2. Run the restore (the target database must already exist):

   ```bash
   RESTORE_CONFIRM=yes ./scripts/restore.sh /var/backups/.../resto-backup-....tar.gz
   ```

   Use `--db-only` or `--files-only` when only one side is needed.

3. Start and verify:

   ```bash
   pm2 startOrReload ecosystem.config.cjs --update-env
   curl -fsS https://YOUR_DOMAIN/api/health
   ```

   `/api/health` returns `200` only when the DB query succeeds; `503` means the
   restore or credentials are not finished.

4. Sign in as an owner and check one recent order, one product image, and the
   WhatsApp status page.

## Notes

- The DB dump does not `DROP DATABASE`; it replaces table contents in the
  existing target database.
- The upload roots are copied into the paths configured on the restoring host.
  If the new host uses different `*_UPLOAD_DIR` values, set them before restore.
- `--no-files` archives have no `files/` directory; restore skips missing
  directories safely.
- Never restore a production backup over a database you have not identified
  first. The scripts read `DATABASE_URL` and print only the database name.
- If a LOCAL/self-signed MariaDB rejects TLS (`certificate is not yet valid`),
  set `BACKUP_DB_SSL=skip` for that run only. Production must keep DB TLS on.
- Root-via-TCP is often disabled on MariaDB (`root@localhost` uses socket auth);
  use a dedicated backup account with SELECT/LOCK TABLES/RELOAD privileges
  instead of root.
