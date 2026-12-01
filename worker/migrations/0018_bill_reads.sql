-- Every AI bill reader upload: who sent it (contact details are required),
-- the stored file, and what the reader found. Shown in the admin UI under
-- "Bill reader". wants_bid_at is set when the visitor asks for competing bids.
-- Files are deleted from R2 after 90 days (r2_key cleared); rows follow the
-- same one-year retention as audit_requests.
CREATE TABLE bill_reads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL,             -- stored lowercased
  phone TEXT NOT NULL,
  company TEXT,
  filename TEXT NOT NULL,
  size INTEGER NOT NULL,
  ip TEXT,
  r2_key TEXT,
  status TEXT NOT NULL DEFAULT 'reading',   -- reading | read | not_bill | failed
  provider TEXT,
  bill_period TEXT,
  negotiable_cents INTEGER,
  carrier_fees_cents INTEGER,
  read_json TEXT,
  error TEXT,
  wants_bid_at INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX idx_bill_reads_created ON bill_reads (created_at);
