const { isDeepStrictEqual } = require('node:util');
const createCalendar = require('./calendar.cjs');

// Deliver each response explicitly so the order never depends on a timer.
const pending = [];
const shown = [];
const select = createCalendar(
  (day, reply) => pending.push({ day, reply }),
  (day, free) => shown.push([day, free])
);

function check(label, actual, expected) {
  if (isDeepStrictEqual(actual, expected)) return;
  console.error(label, 'expected', JSON.stringify(expected), 'got', JSON.stringify(actual));
  process.exit(10);
}

select('Mon');
select('Tue');
check('requested days', pending.map(r => r.day), ['Mon', 'Tue']);
pending[1].reply([[9, 12], [10, 11]]); // A call inside a workshop.
check('nested meetings', shown, [['Tue', [12]]]);
pending[0].reply([]);
check('stale Monday response', shown, [['Tue', [12]]]);
