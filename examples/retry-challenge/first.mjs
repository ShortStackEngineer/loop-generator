export function retry(operation, wait, base = 100) {
  let first;
  for (let i = 0; ; i++) {
    try {
      return operation();
    } catch (error) {
      first ??= error;
      if (!error.transient || i >= 3) throw first;
      wait(base * 2 ** i);
    }
  }
}
