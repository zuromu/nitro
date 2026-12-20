import { afterEach, describe, expect, it, vi } from "vitest";

const { failure, gate, state } = vi.hoisted(() => {
  let release!: () => void;
  const done = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    gate: { done, release: () => release() },
    failure: new Error("task a failed"),
    state: {
      slowStarted: false,
      slowFinished: false,
    },
  };
});

vi.mock("../../src/runtime/internal/app.ts", () => ({
  useNitroApp: () => ({ ready: Promise.resolve() }),
  useNitroHooks: () => ({ hook: vi.fn(() => vi.fn()) }),
}));

vi.mock("#nitro/virtual/tasks", () => ({
  scheduledTasks: [{ cron: "0 0 * * *", tasks: ["failing", "slow"] }],
  scheduleRunner: false,
  tasks: {
    failing: {
      resolve: async () => ({
        run: () => {
          throw failure;
        },
      }),
    },
    slow: {
      resolve: async () => ({
        run: async () => {
          state.slowStarted = true;
          await gate.done;
          state.slowFinished = true;
          return { result: "b" };
        },
      }),
    },
  },
}));

import { runCronTasks } from "../../src/runtime/internal/task.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("runCronTasks", () => {
  it("runs every task on a cron to completion when one fails", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    let settled = false;
    const outcome = runCronTasks("0 0 * * *", {}).then(
      (results) => {
        settled = true;
        return { status: "resolved" as const, results };
      },
      (error) => {
        settled = true;
        return { status: "rejected" as const, error };
      }
    );

    await vi.waitFor(() => expect(state.slowStarted).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(settled).toBe(false);

    gate.release();
    expect(await outcome).toEqual({ status: "rejected", error: failure });
    expect(state.slowFinished).toBe(true);
    expect(consoleError).toHaveBeenCalledWith(
      'Error while running scheduled task "failing"',
      failure
    );
  });
});
