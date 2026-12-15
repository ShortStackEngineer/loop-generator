const retry = require('./retry.cjs');
const attempts = [];
const delays = [];
const result = retry(() => {
  attempts.push(1);
  if (attempts.length < 4) throw Object.assign(Error('busy'), { transient: true });
  return 'ok';
}, ms => delays.push(ms));
if (result !== 'ok' || delays.join(',') !== '100,200,400') {
  console.error('expected delays 100,200,400');
  process.exit(10);
}
let calls = 0;
try {
  retry(() => { calls++; throw Error('invalid'); }, () => {});
} catch (e) {
  if (calls === 1 && e.message === 'invalid') process.exit(0);
}
console.error('must propagate permanent errors immediately');
process.exit(10);
