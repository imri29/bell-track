import { createHash } from "node:crypto";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { createMcpServer } from "@/server/mcp/server";

export const runtime = "nodejs";

const userIdSchema = z.string().trim().min(1);
const tokenAccountSchema = z.union([
  userIdSchema,
  z.strictObject({
    userId: userIdSchema,
    scopes: z.array(z.literal("workouts:write")),
  }),
]);
const tokenAccountsSchema = z.record(z.string().regex(/^[a-f0-9]{64}$/), tokenAccountSchema);

function authenticate(request: Request) {
  const token = /^Bearer ([A-Za-z0-9_-]+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  const configuredAccounts = process.env.BELL_TRACK_MCP_TOKEN_ACCOUNTS;
  if (!token) return;

  const digest = createHash("sha256").update(token).digest("hex");
  const account = readAccount(configuredAccounts, digest);
  if (account) {
    return typeof account === "string"
      ? { userId: account, canLogWorkouts: false }
      : { userId: account.userId, canLogWorkouts: account.scopes.includes("workouts:write") };
  }
  const writeAccount = readAccount(process.env.BELL_TRACK_MCP_WRITE_TOKEN_ACCOUNTS, digest);
  if (typeof writeAccount === "string") {
    return { userId: writeAccount, canLogWorkouts: true };
  }
}

function readAccount(config: string | undefined, digest: string) {
  if (!config) return;
  try {
    const parsed: unknown = JSON.parse(config);
    const accounts = tokenAccountsSchema.safeParse(parsed);
    if (!accounts.success) return;
    return accounts.data[digest];
  } catch {
    return;
  }
}

export async function POST(request: Request) {
  const account = authenticate(request);
  if (!account) {
    return new Response(null, {
      status: 401,
      headers: { "WWW-Authenticate": 'Bearer realm="bell-track"' },
    });
  }

  const server = createMcpServer(account.userId, account.canLogWorkouts);
  const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
  try {
    await server.connect(transport);
    return await transport.handleRequest(request);
  } finally {
    await server.close();
  }
}
