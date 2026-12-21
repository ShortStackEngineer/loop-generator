module.exports = function createCalendar(load, show) {
  let latest = 0;
  return day => {
    const request = ++latest;
    load(day, meetings => {
      if (request !== latest) return;
      const free = [9, 10, 11, 12].filter(hour =>
        !meetings.some(([start, end]) => start <= hour && hour < end)
      );
      show(day, free);
    });
  };
};
