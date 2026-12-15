export function retry(operation, wait, base = 100) {
  for (let i = 0; ; i++) {
    try {
      return operation();
    } catch (error) {
      if (i >= 3) throw error;
      wait(base * 2 ** i);
    }
  }
}
