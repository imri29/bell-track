import { createHash } from "node:crypto";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { createMcpServer } from "@/server/mcp/server";

export const runtime = "nodejs";

const tokenAccountsSchema = z.record(z.string().regex(/^[a-f0-9]{64}$/), z.string().trim().min(1));

function authenticate(request: Request): string | undefined {
  const token = /^Bearer ([A-Za-z0-9_-]+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  const configuredAccounts = process.env.BELL_TRACK_MCP_TOKEN_ACCOUNTS;
  if (!token || !configuredAccounts) return;

  try {
    const parsed: unknown = JSON.parse(configuredAccounts);
    const accounts = tokenAccountsSchema.safeParse(parsed);
    if (!accounts.success) return;
    const digest = createHash("sha256").update(token).digest("hex");
    return accounts.data[digest];
  } catch {
    return;
  }
}

export async function POST(request: Request) {
  const userId = authenticate(request);
  if (!userId) {
    return new Response(null, {
      status: 401,
      headers: { "WWW-Authenticate": 'Bearer realm="bell-track"' },
    });
  }

  const server = createMcpServer(userId);
  const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
  try {
    await server.connect(transport);
    return await transport.handleRequest(request);
  } finally {
    await server.close();
  }
}
