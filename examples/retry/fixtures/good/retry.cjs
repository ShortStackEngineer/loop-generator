module.exports = function retry(operation, wait) {
  for (let i = 0; ; i++) {
    try { return operation(); }
    catch (error) {
      if (!error.transient || i >= 3) throw error;
      wait(100 * 2 ** i);
    }
  }
};
