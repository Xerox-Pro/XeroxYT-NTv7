CREATE TABLE IF NOT EXISTS ntv7_feedback (
 id INTEGER PRIMARY KEY AUTOINCREMENT, created INTEGER NOT NULL, sender TEXT NOT NULL,
 envelope TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ntv7_feedback_rate ON ntv7_feedback(sender,created);
CREATE TABLE IF NOT EXISTS ntv7_feedback_reads (digest TEXT PRIMARY KEY, expires INTEGER NOT NULL);
