import { createHash } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { POST } from "./route";

const { findMany } = vi.hoisted(() => ({
  findMany: vi.fn(async ({ where }: { where: { userId: string } }) =>
    ["alice", "bob"]
      .filter((owner) => owner === where.userId)
      .map((owner) => ({ id: owner, name: `${owner}'s template`, exercises: [] })),
  ),
}));

vi.mock("@/server/db", () => ({ prisma: { workoutTemplate: { findMany } } }));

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

it("discovers the read-only tool, scopes calls to the token owner, and rejects revoked tokens", async () => {
  const accounts = { [digest("alice-token")]: "alice", [digest("bob-token")]: "bob" };
  vi.stubEnv("BELL_TRACK_MCP_TOKEN_ACCOUNTS", JSON.stringify(accounts));

  const discovery = await call("alice-token", "tools/list");
  expect(await discovery.json()).toMatchObject({
    result: { tools: [{ name: "list_templates", annotations: { readOnlyHint: true } }] },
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
