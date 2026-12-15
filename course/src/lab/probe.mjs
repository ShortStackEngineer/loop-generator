// A deterministic clock captures each requested delay without sleeping.
export function probe(retry, base, failure = "transient") {
  const delays = [];
  const error = Object.assign(new Error("Request failed"), { transient: failure !== "permanent" });
  let calls = 0;
  let result;
  try {
    result = retry(() => {
      calls++;
      if (calls > 8) throw new Error("Exceeded the test call limit");
      if (failure === "transient" && calls === 4) return "ok";
      throw error;
    }, ms => delays.push(ms), base);
  } catch (caught) {
    if (caught !== error) throw caught;
    result = "propagated";
  }
  return { calls, delays, result };
}

export function evaluate(retry, checks) {
  const failures = [];
  const first = probe(retry, 100);
  if (first.calls !== 4 || first.result !== "ok") failures.push("expected success on attempt 4");
  if (checks.timing && String(first.delays) !== String(checks.schedule)) {
    failures.push("expected delays " + checks.schedule + ", got " + first.delays);
  }
  if (checks.variable) {
    const custom = probe(retry, 25);
    if (String(custom.delays) !== "25,50,100" || custom.result !== "ok") failures.push("expected delays 25,50,100 with base 25");
  }
  if (checks.permanent) {
    const invalid = probe(retry, 100, "permanent");
    if (invalid.calls !== 1 || invalid.delays.length || invalid.result !== "propagated") {
      failures.push("permanent errors must propagate immediately");
    }
  }
  if (checks.limit) {
    const outage = probe(retry, 100, "outage");
    if (outage.calls !== 4 || outage.delays.length !== 3 || outage.result !== "propagated") {
      failures.push("stop after three retries and propagate the error");
    }
  }
  return failures;
}
