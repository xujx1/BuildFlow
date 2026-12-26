INSERT INTO events(owner,device,run,seq,occurred,received,payload)
VALUES (:owner,:device,:run,:seq,:occurred,:received,:payload)
ON CONFLICT(owner,device,run,seq) DO NOTHING;
