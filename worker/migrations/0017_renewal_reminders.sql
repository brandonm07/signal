-- Renewal reminders requested from the Technology Spend Inventory tool.
-- Double opt-in: nothing is sent until confirmed_at is set. sent_at is set
-- before sending (claim), so each reminder goes out at most once. The
-- suppressions table is still checked at send time.
CREATE TABLE renewal_reminders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL,          -- always stored lowercased
  provider TEXT NOT NULL,
  ends_on TEXT NOT NULL,        -- contract end date, YYYY-MM-DD
  remind_on TEXT NOT NULL,      -- 90 days before ends_on (or signup day)
  confirmed_at INTEGER,
  sent_at INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX idx_renewal_reminders_due ON renewal_reminders (remind_on) WHERE sent_at IS NULL;
CREATE INDEX idx_renewal_reminders_email ON renewal_reminders (email);
