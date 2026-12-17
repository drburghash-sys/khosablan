CREATE TABLE IF NOT EXISTS rooms (code TEXT PRIMARY KEY NOT NULL, revision INTEGER NOT NULL DEFAULT 0, body TEXT NOT NULL, expires INTEGER NOT NULL);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS rooms_expiration_idx ON rooms(expires);
