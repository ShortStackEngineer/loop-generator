import { retry } from "../../retry.mjs";
import { outage } from "../../outage.mjs";
const { failures } = outage(retry, true);
if (failures.length) {
  console.error(failures.join("\n"));
  process.exitCode = 10;
}
