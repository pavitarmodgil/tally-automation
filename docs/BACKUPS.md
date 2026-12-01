# Backups and getting your data out

Two layers, because they protect against different things:

| | What it is | Protects against | Who |
|---|---|---|---|
| **Database backup** | A full copy of the MongoDB database (snapshot or `mongodump`) | A deleted collection, a bad migration, a lost account | Owner, on a schedule |
| **Export all data** | A ZIP of CSV files from the app | Lock-in; "I want it in Excel"; a readable copy to keep | Owner, any time |

Tally keeps its own data. A voucher that reached Tally stays there even if this app's database is lost; what the app alone holds is orders not yet approved, customers' phone numbers, price lists, payments waiting for confirmation, and the history.

## Export all data (in the app)

Settings → **Export all data (.zip)** (owner only). The file has:

- `customers.csv`, `items.csv`: the same columns as the Import CSV buttons, so they can be imported again;
- `orders.csv`, `order-lines.csv`, `receipts.csv`, `adjustments.csv`, `price-lists.csv`: amounts in rupees, times in IST;
- `users.csv` (no passwords), `audit-log.csv` (latest 50,000 entries), `settings.json`, and a `README.txt`.

It holds customer names, phone numbers and amounts: keep it private. Each export is recorded in the audit log. Taking one a month is a good habit.

This is a readable copy, not a restore point: the app cannot rebuild itself from these CSVs (sessions, sync history and counters are not in them). For that, use a database backup.

## Database backups

### MongoDB Atlas

The free tier (M0) has **no** Atlas backups. Paid tiers take snapshots automatically; what is kept, and for how long, depends on the tier, so check the cluster's **Backup** tab in Atlas before relying on it. A snapshot is restored from that tab (Restore → choose the snapshot → restore to this or another cluster).

Needs owner verification: none of this has been tried on the production cluster. Do the restore drill below once.

### Any MongoDB: `mongodump` (free)

Install the [MongoDB Database Tools](https://www.mongodb.com/try/download/database-tools) on a PC you control. Then, with the same connection string the app uses (keep it out of scripts that others can read):

```powershell
$env:MONGO_URI = "<connection string>"
mongodump --uri $env:MONGO_URI --db tally_automation --archive="backup-$(Get-Date -Format yyyy-MM-dd).gz" --gzip
```

Use the database name from `MONGO_DB_NAME`. Keep at least the last four weekly files, one of them off that PC (a USB drive or cloud storage).

To run it every Sunday night, put the two lines in `backup.ps1` and add a Windows Task Scheduler task: Trigger weekly, Action `powershell.exe -File C:\backups\backup.ps1`, "Run whether user is logged on or not".

### Restore drill (do it once, then twice a year)

Restore into a **separate** database so the live one is untouched:

```powershell
mongorestore --uri $env:MONGO_URI --archive=backup-2026-11-23.gz --gzip --nsFrom "tally_automation.*" --nsTo "tally_restore_check.*"
```

Then check the counts match (orders, customers, receipts) in Atlas's Data Explorer or `mongosh`, and drop `tally_restore_check`.

To really restore after a loss: stop the app, restore into the app's database name (`--drop` replaces collections), start the app, and press **Retry** on any sync that shows a problem. The exactly-once checks look in Tally before posting again, so a voucher that already reached Tally is not duplicated.
