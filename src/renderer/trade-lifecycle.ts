type Guard = (reason: "quit" | "navigate") => Promise<boolean>;
let guard: Guard | undefined;
let pending: { guard: Guard; result: Promise<boolean> } | undefined;
export function setTradingGuard(next: Guard) {
  guard = next;
  return () => {
    if (guard === next) guard = undefined;
  };
}
export function prepareTradingLeave(reason: "quit" | "navigate") {
  const current = guard;
  if (!current) return Promise.resolve(true);
  if (pending?.guard === current)
    return reason === "quit" ? pending.result : Promise.resolve(false);
  const result = Promise.resolve().then(() => current(reason));
  const request = { guard: current, result };
  pending = request;
  const clear = () => {
    if (pending === request) pending = undefined;
  };
  void result.then(clear, clear);
  return result;
}
