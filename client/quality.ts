function evaluate(ctx: EvaluationContext): EvaluationResult {
  // Only a stage index, a percentage, and the four independent evidence bits.
  const fields = /^bfq:([0-8]):(100|[1-9]?[0-9]):(-|1[0-5]|[0-9])$/.exec(String(ctx.observation.output));
  if (!fields) {
    return { scores: [{ name: "BuildFlow quality verified", dataType: "BOOLEAN",
      value: false, comment: "Invalid evidence format" }] };
  }
  const declared = Number(fields[2]);
  const mask = Number(fields[3]);
  const hasChecks = fields[3] !== "-";
  const computed = [1, 2, 4, 8].filter(bit => (mask & bit) !== 0).length * 25;
  const verified = hasChecks && declared === computed;
  return { scores: [
    { name: "BuildFlow artifact quality", dataType: "NUMERIC", value: hasChecks ? computed : declared,
      comment: hasChecks ? "Recalculated from local checks" : "Reported only" },
    { name: "BuildFlow quality verified", dataType: "BOOLEAN", value: verified,
      comment: verified ? "Score matches evidence" : "Missing or inconsistent checks" },
    { name: "BuildFlow artifact passed", dataType: "BOOLEAN", value: verified && mask === 15,
      comment: "All four checks required" }
  ] };
}
