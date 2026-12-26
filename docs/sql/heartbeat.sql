SELECT device, max(received) AS last_seen FROM events
WHERE owner = :owner AND run = '@heartbeat' GROUP BY device;
