// The original test reuses an Error. Giving each attempt a distinct object
// lets the assertion distinguish the first failure from the last.
export function outage(retry, distinct) {
  const errors = [];
  const delays = [];
  let caught;
  try {
    retry(() => {
      if (errors.length >= 8) throw new Error("Exceeded the test call limit");
      const error = distinct || !errors.length
        ? Object.assign(new Error("Unavailable"), { transient: true })
        : errors[0];
      errors.push(error);
      throw error;
    }, ms => delays.push(ms));
  } catch (error) {
    if (!errors.includes(error)) throw error;
    caught = error;
  }
  const attempt = errors.lastIndexOf(caught) + 1;
  const failures = [];
  if (!distinct && String(delays) !== "100,200,400") failures.push("expected delays 100,200,400");
  if (errors.length !== 4 || caught !== errors[3]) {
    failures.push("Expected error 4, caught " + (attempt || "none"));
  }
  return { calls: errors.length, delays, attempt, failures };
}
