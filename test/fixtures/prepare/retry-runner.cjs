// Trusted runner for compiled data. Unexpected exceptions remain harness errors.
const retry = require("./retry.cjs");
const { input, expected, diagnostic } = require("./cases.json").find(c => c.id === process.argv[2]);
const errors = input.map(kind => Object.assign(new Error(kind), { transient: kind === "transient" }));
const delays = [];
let calls = 0;
let result;
try {
  result = retry(() => {
    const error = errors[calls++];
    if (error) throw error;
    return "ok";
  }, ms => delays.push(ms));
} catch (error) {
  if (!errors.includes(error)) throw error;
  result = error;
}
const target = expected.result === "ok" ? "ok" : errors[expected.calls - 1];
if (calls !== expected.calls || result !== target ||
    (expected.delays && JSON.stringify(delays) !== JSON.stringify(expected.delays))) {
  console.error(diagnostic);
  process.exitCode = 10;
}
