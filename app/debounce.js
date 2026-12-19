/* Save the latest value after a quiet moment; flush() saves at once (leaving, going to background). */
export function debounceSave(save, ms = 500) {
  let timer = 0;
  let pending = false;
  let value;

  async function flush() {
    clearTimeout(timer);
    if (!pending) return;
    pending = false;
    await save(value);
  }

  return {
    schedule(next) {
      value = next;
      pending = true;
      clearTimeout(timer);
      timer = setTimeout(() => { flush().catch((err) => console.error(err)); }, ms);
    },
    flush,
  };
}
