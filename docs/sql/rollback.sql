-- Only for an empty, isolated rehearsal database. Abort if records exist.
SAVEPOINT undo_initial;
CREATE TEMP TABLE empty_guard (n INTEGER CHECK(n = 0));
INSERT OR ROLLBACK INTO empty_guard SELECT count(*) FROM events;
DROP TABLE empty_guard;
DROP INDEX recent_events;
DROP TABLE events;
RELEASE undo_initial;
