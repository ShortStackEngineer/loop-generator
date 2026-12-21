module.exports = function createCalendar(load, show) {
  return day => {
    load(day, meetings => {
      const free = [9, 10, 11, 12].filter(hour =>
        !meetings.some(([start, end]) => start <= hour && hour < end)
      );
      show(day, free);
    });
  };
};
