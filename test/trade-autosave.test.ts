import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TradeAutosave } from "../src/renderer/trade-autosave";
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-22T10:00:00Z"));
});
afterEach(() => vi.useRealTimers());
it("debounces changes, never serializes an acknowledged unchanged state and flushes without waiting", async () => {
  const saved = vi.fn(async () => "ok"),
    success = vi.fn(),
    scheduler = new TradeAutosave(success, vi.fn());
  scheduler.change({ key: "a", save: saved });
  await vi.advanceTimersByTimeAsync(1500);
  scheduler.change({ key: "b", save: saved });
  await vi.advanceTimersByTimeAsync(1999);
  expect(saved).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(saved).toHaveBeenCalledTimes(1);
  expect(success).toHaveBeenCalledWith("b", "ok");
  scheduler.change({ key: "b", save: saved });
  await vi.advanceTimersByTimeAsync(20000);
  expect(saved).toHaveBeenCalledTimes(1);
  scheduler.change({ key: "c", save: saved });
  await scheduler.flush();
  expect(saved).toHaveBeenCalledTimes(2);
  scheduler.dispose();
});
it("starts a checkpoint within 15 seconds of continuous changes", async () => {
  const saved = vi.fn(async () => true),
    scheduler = new TradeAutosave(vi.fn(), vi.fn());
  for (let i = 0; i < 30; i++) {
    scheduler.change({ key: String(i), save: saved });
    await vi.advanceTimersByTimeAsync(500);
  }
  expect(saved).toHaveBeenCalledTimes(1);
  scheduler.dispose();
});
it("keeps only the latest pending value while one writer runs, and acknowledges its own key", async () => {
  let release!: (x: string) => void;
  const first = new Promise<string>((r) => (release = r)),
    success = vi.fn(),
    latest = vi.fn(async () => "latest"),
    scheduler = new TradeAutosave(success, vi.fn());
  scheduler.change({ key: "a", save: () => first });
  await vi.advanceTimersByTimeAsync(2000);
  scheduler.change({ key: "b", save: vi.fn() });
  scheduler.change({ key: "c", save: latest });
  await vi.advanceTimersByTimeAsync(10000);
  expect(latest).not.toHaveBeenCalled();
  release("old");
  await Promise.resolve();
  await scheduler.flush();
  expect(success.mock.calls.map((c) => c[0])).toEqual(["a", "c"]);
  expect(latest).toHaveBeenCalledTimes(1);
  scheduler.dispose();
});
it("retries at 5/15/30 seconds, stops after the budget and allows explicit retry", async () => {
  const save = vi
      .fn<() => Promise<string>>()
      .mockRejectedValue(new Error("disk")),
    failure = vi.fn(),
    scheduler = new TradeAutosave(vi.fn(), failure);
  scheduler.change({ key: "a", save });
  await vi.advanceTimersByTimeAsync(2000);
  expect(save).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(4999);
  expect(save).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(save).toHaveBeenCalledTimes(2);
  scheduler.change({ key: "new", save });
  await vi.advanceTimersByTimeAsync(45000);
  expect(save).toHaveBeenCalledTimes(4);
  await vi.advanceTimersByTimeAsync(300000);
  expect(save).toHaveBeenCalledTimes(4);
  save.mockResolvedValue("ok");
  scheduler.retry();
  await vi.advanceTimersByTimeAsync(1);
  expect(save).toHaveBeenCalledTimes(5);
  expect(failure).toHaveBeenCalledTimes(4);
  scheduler.dispose();
});
it("turning off during a failing in-flight write never resurrects cancelled pending work", async () => {
  let reject!: (e: Error) => void;
  const pending = new Promise<string>((_r, j) => (reject = j)),
    save = vi.fn(() => pending),
    scheduler = new TradeAutosave(vi.fn(), vi.fn());
  scheduler.change({ key: "a", save });
  await vi.advanceTimersByTimeAsync(2000);
  scheduler.change(null);
  reject(new Error("disk"));
  await vi.advanceTimersByTimeAsync(100000);
  expect(save).toHaveBeenCalledTimes(1);
  scheduler.dispose();
});
it("resumes the remaining retry budget after a busy pause without resetting it on typing", async () => {
  const save = vi
      .fn<() => Promise<string>>()
      .mockRejectedValue(new Error("disk")),
    scheduler = new TradeAutosave(vi.fn(), vi.fn());
  scheduler.change({ key: "a", save });
  await vi.advanceTimersByTimeAsync(2000);
  scheduler.change(null);
  scheduler.change({ key: "b", save });
  await vi.advanceTimersByTimeAsync(5000);
  expect(save).toHaveBeenCalledTimes(2);
  scheduler.dispose();
});

it("reverting to the acknowledged draft cancels a different pending checkpoint", async () => {
  const writes: string[] = [];
  const scheduler = new TradeAutosave(vi.fn(), vi.fn());
  const task = (key: string) => ({key, save: async () => {writes.push(key);return key;}});
  scheduler.change(task("a"));
  await scheduler.flush();
  scheduler.change(task("b"));
  await vi.advanceTimersByTimeAsync(1000);
  scheduler.change(task("a"));
  await vi.advanceTimersByTimeAsync(20000);
  await scheduler.flush();
  expect(writes).toEqual(["a"]);
  scheduler.dispose();
});

it("reverting while a different checkpoint is running republishes the current draft after it", async () => {
  const writes: string[] = [];
  let release!: () => void;
  const delayed = new Promise<void>(resolve => {release = resolve;});
  const scheduler = new TradeAutosave(vi.fn(), vi.fn());
  const original = {key:"a",save:async()=>{writes.push("a");return "a";}};
  scheduler.change(original);
  await scheduler.flush();
  scheduler.change({key:"b",save:async()=>{writes.push("b");await delayed;return "b";}});
  await vi.advanceTimersByTimeAsync(2000);
  scheduler.change(original);
  release();
  await scheduler.flush();
  expect(writes).toEqual(["a","b","a"]);
  scheduler.dispose();
});

it("returning to the running draft drops a superseded pending value without a duplicate write", async () => {
  const writes: string[] = [];
  let release!: () => void;
  const delayed = new Promise<void>(resolve => {release=resolve;});
  const scheduler = new TradeAutosave(vi.fn(),vi.fn());
  const current = {key:"a",save:async()=>{writes.push("a");await delayed;return "a";}};
  scheduler.change(current);
  await vi.advanceTimersByTimeAsync(2000);
  scheduler.change({key:"b",save:async()=>{writes.push("b");return "b";}});
  scheduler.change(current);
  release();
  await scheduler.flush();
  expect(writes).toEqual(["a"]);
  scheduler.dispose();
});

it.each(["during", "after"])("republishes a reverted draft when the different write fails %s the return", async (timing) => {
  const writes: string[]=[];
  let reject!: (error:Error)=>void;
  const delayed=new Promise<string>((_resolve,fail)=>{reject=fail;});
  const scheduler=new TradeAutosave(vi.fn(),vi.fn());
  const original={key:"a",save:async()=>{writes.push("a");return "a";}};
  scheduler.change(original);
  await scheduler.flush();
  scheduler.change({key:"b",save:async()=>{writes.push("b");return delayed;}});
  await vi.advanceTimersByTimeAsync(2000);
  if(timing==="during") scheduler.change(original);
  reject(new Error("publication acknowledgement failed"));
  await vi.advanceTimersByTimeAsync(1);
  if(timing==="after") scheduler.change(original);
  await vi.advanceTimersByTimeAsync(5000);
  expect(writes).toEqual(["a","b","a"]);
  scheduler.dispose();
});
