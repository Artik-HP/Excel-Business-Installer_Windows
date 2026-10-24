import { afterEach, expect, it, vi } from "vitest";
import {
  prepareTradingLeave,
  setTradingGuard,
} from "../src/renderer/trade-lifecycle";
let clear: (() => void) | undefined;
afterEach(() => {
  clear?.();
  clear = undefined;
});
it("joins repeated quit requests and refuses navigation while the same choice is pending", async () => {
  let answer!: (ok: boolean) => void;
  const choice = new Promise<boolean>((r) => (answer = r)),
    guard = vi.fn(() => choice);
  clear = setTradingGuard(guard);
  const first = prepareTradingLeave("quit"),
    retry = prepareTradingLeave("quit");
  expect(first).toBe(retry);
  expect(await prepareTradingLeave("navigate")).toBe(false);
  expect(guard).toHaveBeenCalledTimes(1);
  answer(true);
  expect(await first).toBe(true);
  expect(await retry).toBe(true);
});
it("an old unmounted user's pending guard cannot replace or clear the new user's guard", async () => {
  let answer!: (ok: boolean) => void;
  const old = setTradingGuard(() => new Promise<boolean>((r) => (answer = r))),
    first = prepareTradingLeave("quit");
  await Promise.resolve();
  old();
  const fresh = vi.fn(async () => true);
  clear = setTradingGuard(fresh);
  const second = prepareTradingLeave("quit");
  answer(false);
  expect(await first).toBe(false);
  expect(await second).toBe(true);
  expect(fresh).toHaveBeenCalledTimes(1);
});
