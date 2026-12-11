import { createHash } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { POST } from "./route";

const { findMany, findWorkout, findHistory, createWorkout, findExercises } = vi.hoisted(() => ({
  findHistory: vi.fn(),
  findWorkout: vi.fn(),
  createWorkout: vi.fn(),
  findExercises: vi.fn(),
  findMany: vi.fn(async ({ where }: { where: { userId: string } }) =>
    ["alice", "bob"]
      .filter((owner) => owner === where.userId)
      .map((owner) => ({ id: owner, name: `${owner}'s template`, exercises: [] })),
  ),
}));

vi.mock("@/server/db", () => ({
  prisma: {
    workoutTemplate: { findMany },
    workout: { findFirst: findWorkout, findMany: findHistory, create: createWorkout },
    exercise: { findMany: findExercises },
  },
}));

const digest = (token: string) => createHash("sha256").update(token).digest("hex");

function call(token: string, method: string, params = {}) {
  return POST(
    new Request("http://localhost/api/mcp", {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
  );
}

afterEach(() => vi.unstubAllEnvs());

it("requires write scope and saves once per account and request ID", async () => {
  vi.stubEnv(
    "BELL_TRACK_MCP_TOKEN_ACCOUNTS",
    JSON.stringify({
      [digest("read-token")]: "alice",
    }),
  );
  vi.stubEnv(
    "BELL_TRACK_MCP_WRITE_TOKEN_ACCOUNTS",
    JSON.stringify({ [digest("write-token")]: "alice" }),
  );
  const params = {
    name: "log_workout",
    arguments: {
      requestId: "123e4567-e89b-42d3-a456-426614174000",
      date: "2026-12-10T16:00:00+02:00",
      exercises: [{ name: "Farmers Carry", sets: 4, unit: "TIME", reps: "40", restTime: 20 }],
    },
  };
  const denied = await call("read-token", "tools/call", params);
  expect(await denied.json()).toMatchObject({ result: { isError: true } });
  expect(createWorkout).not.toHaveBeenCalled();

  findWorkout.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "saved" });
  findExercises.mockResolvedValueOnce([{ id: "carry", name: "Farmers Carry" }]);
  const first = await call("write-token", "tools/call", params);
  const firstBody = await first.json();
  expect(firstBody).toMatchObject({ result: { structuredContent: { alreadyLogged: false } } });
  const { workoutId } = firstBody.result.structuredContent;
  expect(createWorkout).toHaveBeenCalledWith(
    expect.objectContaining({
      data: expect.objectContaining({
        id: workoutId,
        userId: "alice",
        exercises: {
          create: [
            { exerciseId: "carry", order: 0, sets: 4, unit: "TIME", reps: "40", restTime: 20 },
          ],
        },
      }),
    }),
  );
  const retry = await call("write-token", "tools/call", params);
  expect(await retry.json()).toMatchObject({
    result: { structuredContent: { workoutId, alreadyLogged: true } },
  });
  expect(createWorkout).toHaveBeenCalledTimes(1);
  expect(findWorkout).toHaveBeenLastCalledWith({
    where: { id: workoutId, userId: "alice" },
    select: { id: true },
  });
});

it("discovers the read-only tool, scopes calls to the token owner, and rejects revoked tokens", async () => {
  const accounts = { [digest("alice-token")]: "alice", [digest("bob-token")]: "bob" };
  vi.stubEnv("BELL_TRACK_MCP_TOKEN_ACCOUNTS", JSON.stringify(accounts));

  const discovery = await call("alice-token", "tools/list");
  expect(await discovery.json()).toMatchObject({
    result: {
      tools: [
        { name: "list_templates", annotations: { readOnlyHint: true } },
        { name: "list_workout_history", annotations: { readOnlyHint: true } },
      ],
    },
  });

  for (const owner of ["alice", "bob"]) {
    const response = await call(`${owner}-token`, "tools/call", { name: "list_templates" });
    expect(await response.json()).toMatchObject({
      result: { structuredContent: { templates: [{ id: owner }] } },
    });
  }

  vi.stubEnv("BELL_TRACK_MCP_TOKEN_ACCOUNTS", JSON.stringify({ [digest("bob-token")]: "bob" }));
  const revoked = await call("alice-token", "tools/call", { name: "list_templates" });
  expect(revoked.status).toBe(401);
  expect(findMany).toHaveBeenCalledTimes(2);
});

it("returns logged weights and swap notes to the read token's account", async () => {
  vi.stubEnv(
    "BELL_TRACK_MCP_TOKEN_ACCOUNTS",
    JSON.stringify({ [digest("history-token")]: "alice" }),
  );
  const workout = {
    id: "bellplex",
    date: new Date("2026-12-10T15:00:00Z"),
    duration: null,
    notes: "Bellplex. Replaced half-kneeling presses with bodyweight squats.",
    exercises: [
      { exercise: { name: "Bodyweight Squats" }, weight: 0, reps: "", unit: "REPS" },
      { exercise: { name: "Farmers Carry" }, weight: 36, reps: "40", unit: "TIME", restTime: 20 },
    ],
  };
  findHistory.mockResolvedValueOnce([workout, { ...workout, id: "older" }]);
  const response = await call("history-token", "tools/call", {
    name: "list_workout_history",
    arguments: { search: "Bellplex", limit: 1 },
  });
  expect(findHistory).toHaveBeenCalledWith(
    expect.objectContaining({
      where: expect.objectContaining({
        userId: "alice",
        OR: expect.arrayContaining([{ notes: { contains: "Bellplex", mode: "insensitive" } }]),
      }),
      take: 2,
    }),
  );
  expect(await response.json()).toMatchObject({
    result: {
      structuredContent: {
        workouts: [
          {
            id: "bellplex",
            date: "2026-12-10T15:00:00.000Z",
            notes: workout.notes,
            exercises: [
              { name: "Bodyweight Squats", weightKg: 0, reps: null },
              {
                name: "Farmers Carry",
                weightKg: 36,
                reps: "40",
                unit: "TIME",
                restTimeSeconds: 20,
              },
            ],
          },
        ],
        nextOffset: 1,
      },
    },
  });
});
