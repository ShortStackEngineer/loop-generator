const retry = require("./retry.cjs");

function reject(message) {
  console.error(message);
  process.exit(10);
}

const delays = [];
const wait = ms => delays.push(ms);
const busy = Object.assign(new Error("busy"), { transient: true });
let calls = 0;

switch (process.argv[2]) {
  case "backoff": {
    const result = retry(() => {
      if (++calls < 4) throw busy;
      return "ok";
    }, wait);
    if (result !== "ok" || delays.join(",") !== "100,200,400") reject("expected delays 100,200,400");
    break;
  }
  case "permanent": {
    const invalid = new Error("invalid");
    try {
      retry(() => {
        if (++calls === 1) throw invalid;
        return "unexpected retry";
      }, wait);
    } catch (error) {
      if (error !== invalid) throw error;
      if (calls === 1 && delays.length === 0) break;
    }
    reject("must propagate permanent errors immediately");
    break;
  }
  case "limit": {
    try {
      retry(() => {
        // Bound the operation even if the client ignores the retry budget.
        if (++calls <= 4) throw busy;
        return "unexpected recovery";
      }, wait);
    } catch (error) {
      if (error !== busy) throw error;
      if (calls === 4 && delays.length === 3) break;
    }
    reject("expected exactly three retries");
    break;
  }
  default:
    throw new Error("Unknown check");
}
