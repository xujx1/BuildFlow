SELECT device, run, seq, occurred, received, payload FROM events
WHERE owner = :owner AND device = :device AND run = :run
ORDER BY seq;
