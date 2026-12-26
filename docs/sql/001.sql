CREATE TABLE events (
  owner TEXT NOT NULL,
  device TEXT NOT NULL,
  run TEXT NOT NULL,
  seq INTEGER NOT NULL CHECK(seq >= 1),
  occurred INTEGER NOT NULL CHECK(occurred >= 0),
  received INTEGER NOT NULL CHECK(received >= 0),
  payload TEXT NOT NULL CHECK(json_valid(payload)),
  PRIMARY KEY (owner, device, run, seq)
) WITHOUT ROWID;
CREATE INDEX recent_events ON events(owner, received DESC);
