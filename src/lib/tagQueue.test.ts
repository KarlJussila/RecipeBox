import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { tagQueue } from "./tagQueue";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());
const settle = () => vi.advanceTimersByTimeAsync(0);

/** A box of untagged recipes, tagged by an AI that answers when told to. */
function box(ids: string[], atOnce = 1) {
  const state = { atOnce, auto: true, waiting: [...ids], started: [] as string[], busy: new Set<string>(), errors: [] as unknown[] };
  const answers = new Map<string, { done: () => void; fail: (e: Error) => void }>();
  const queue = tagQueue({
    atOnce: () => state.atOnce,
    next: async (except) => (state.auto && state.waiting.find((id) => !except.includes(id))) || null,
    tag: (id) => {
      state.started.push(id);
      return new Promise<void>((resolve, fail) =>
        answers.set(id, {
          done: () => {
            state.waiting = state.waiting.filter((w) => w !== id);
            resolve();
          },
          fail,
        }),
      );
    },
    onBusy: (busy) => (state.busy = busy),
    onError: (e) => state.errors.push(e),
  });
  const answer = async (id: string, error?: string) => {
    const { done, fail } = answers.get(id)!;
    if (error) fail(new Error(error));
    else done();
    await settle();
  };
  return { state, queue, answer };
}

test("tags one at a time, and each recipe once", async () => {
  const { state, queue, answer } = box(["a", "b"]);
  queue.start();
  queue.start();
  await settle();
  expect(state.started).toEqual(["a"]);
  await answer("a");
  await answer("b");
  expect(state.started).toEqual(["a", "b"]);
  expect(state.busy.size).toBe(0);
});

test("tags several different recipes at once", async () => {
  const { state, queue, answer } = box(["a", "b", "c", "d"], 3);
  queue.start();
  await settle();
  expect(state.started).toEqual(["a", "b", "c"]);
  expect([...state.busy]).toEqual(["a", "b", "c"]);
  await answer("b");
  expect(state.started).toEqual(["a", "b", "c", "d"]);
});

test("a change to how many takes effect while tagging", async () => {
  const { state, queue, answer } = box(["a", "b", "c", "d", "e"]);
  queue.start();
  await settle();
  state.atOnce = 3;
  queue.start();
  await settle();
  expect(state.started).toEqual(["a", "b", "c"]);
  state.atOnce = 1;
  await answer("a");
  await answer("b");
  expect(state.started).toHaveLength(3);
  await answer("c");
  expect(state.started).toEqual(["a", "b", "c", "d"]);
});

test("a recipe that was asked for goes next, once, even with automatic tagging off", async () => {
  const { state, queue, answer } = box(["a", "b", "c"], 2);
  queue.start();
  await settle();
  queue.ask("c");
  expect(state.busy.has("c")).toBe(true);
  await answer("a");
  await answer("b");
  expect(state.started).toEqual(["a", "b", "c"]);
  await answer("c");

  state.auto = false;
  state.waiting = ["d", "e"];
  queue.ask("e");
  await settle();
  expect(state.started.slice(3)).toEqual(["e"]);
});

test("a failure stops the rest until a retry, and is reported once", async () => {
  const { state, queue, answer } = box(["a", "b", "c"], 2);
  queue.start({ reportErrors: true });
  await settle();
  await answer("a", "offline");
  await answer("b", "offline");
  expect(state.errors).toHaveLength(1);
  expect(state.started).toEqual(["a", "b"]);

  await vi.advanceTimersByTimeAsync(60_000);
  expect(state.started).toEqual(["a", "b", "a", "b"]);
  // The next wait is longer, and nobody is waiting on this answer.
  await answer("a", "offline");
  await answer("b", "offline");
  expect(state.errors).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(state.started).toHaveLength(4);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(state.started).toHaveLength(6);
});

test("after a failure, a recipe that was asked for is still tried", async () => {
  const { state, queue, answer } = box(["a", "b", "c"]);
  queue.start();
  await settle();
  queue.ask("c");
  await answer("a", "offline");
  expect(state.started).toEqual(["a", "c"]);
  await answer("c", "offline");
  expect(state.errors).toHaveLength(1);
  expect(state.started).toEqual(["a", "c"]);
});
