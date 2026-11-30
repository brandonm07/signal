-- Portal sign-out switch. Every portal login link and session carries the
-- client's current version; bumping it (admin UI, "Sign out of portal")
-- voids all of that client's outstanding links and sessions at once.
ALTER TABLE clients ADD COLUMN portal_session_version INTEGER NOT NULL DEFAULT 0;
