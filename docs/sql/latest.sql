WITH ranked AS (
  SELECT device, run, seq, occurred, received, payload,
    row_number() OVER (PARTITION BY device, run ORDER BY seq DESC) AS pos,
    count(*) OVER (PARTITION BY device, run) AS seen
  FROM events WHERE owner = :owner AND run <> '@heartbeat'
)
SELECT device, run, seq, occurred, received, payload, seq - seen AS missing
FROM ranked WHERE pos = 1 ORDER BY occurred DESC, device, run;
