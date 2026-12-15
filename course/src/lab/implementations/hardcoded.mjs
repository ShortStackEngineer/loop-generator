export function retry(operation, wait, base = 100) {
  for (let i = 0; ; i++) {
    try {
      return operation();
    } catch (error) {
      if (!error.transient || i >= 3) throw error;
      wait([100, 200, 400][i]);
    }
  }
}
