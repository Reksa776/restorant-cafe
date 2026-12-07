# WhatsApp (Baileys) — single-socket limits

## One owner, one session

The Next.js app process owns the ONLY Baileys socket
(`src/services/whatsapp/session-manager.ts`). There is no WhatsApp worker
container and no queue consumer. Run exactly one app process against one
`WHATSAPP_SESSION_DIR`:

- Do **not** start a second process (worker, second PM2 app, horizontally
  scaled instance) against the same session directory. Baileys is not a
  multi-consumer protocol; two sockets on one session cause logouts and
  reconnect loops.
- Do **not** set both `WHATSAPP_SESSION_DIR` and the legacy
  `WHATSAPP_SESSION_PATH` to different paths.
- After a restore, the session in the backup belongs to the old host. If the
  number is re-linked elsewhere, delete the restored session and scan the QR
  again from `/admin/whatsapp`.

## Disconnect or ban never blocks business writes

Notifications go through `sendWhatsAppNotification()`
(`src/services/whatsapp/whatsapp-notifier.ts`):

- it is **best-effort and never throws**;
- it records an `OUTGOING/sent` row only after the socket accepted the send;
- a disconnected, banned or timed-out socket returns `false` and logs a
  warning — it does not fail the order, checkout, payment, POS, table update or
  status transition that triggered it;
- order status and payment rows are committed independently, so the customer
  flow continues even when WhatsApp is offline.

There is intentionally no durable retry queue. If a notification is missed,
the operational data (order page, kitchen board, customer status) is still the
source of truth. Reconnect the device from `/admin/whatsapp` and resend manually
if needed.

## Reconnect

1. Open `/admin/whatsapp` and check the status endpoint.
2. Use **Reconnect**; if the device was logged out on the phone, use
   **Disconnect** then scan the new QR.
3. Confirm the session directory is writable by the app user and is backed up
   by `scripts/backup.sh`.
