-- Client portal passwords. NULL until the client sets one after their first
-- emailed sign-in link. Holds a PBKDF2 hash (see shared.ts hashPassword),
-- never the password itself.
ALTER TABLE clients ADD COLUMN portal_password_hash TEXT;
