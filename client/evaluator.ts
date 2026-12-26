function evaluate(ctx: EvaluationContext): EvaluationResult {
  const state = ctx.observation.output;
  const passed = state === "done" || state === "completed";
  return { scores: [{ name: "BuildFlow stage passed", dataType: "BOOLEAN",
    value: passed, comment: passed ? "Stage completed" : "Stage failed" }] };
}
