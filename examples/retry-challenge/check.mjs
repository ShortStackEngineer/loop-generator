import { retry } from "./retry.mjs";
import { outage } from "./outage.mjs";
const { failures } = outage(retry, false);
if (failures.length) {
  console.error(failures.join("\n"));
  process.exitCode = 10;
}
