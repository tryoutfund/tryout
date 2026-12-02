import { handleMcp, toolCatalog } from '@/server/mcp'
import { json, preflight, limited, rateLimited, ipOf } from '@/server/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 30

export async function POST(req: Request) {
  if (limited(req)) return json(429, { jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Rate limited: 120 requests a minute per IP. Try again shortly.' } })
  let body: unknown
  try { body = await req.json() } catch { return json(400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) }
  const r = await handleMcp(body, { ip: ipOf(req) })
  return json(r.status, r.json)
}

// An MCP client may GET this URL to open a server-to-client event stream: this server answers in JSON only, so it
// gets a 405. Anyone else (a browser, a checker) gets the server card.
export async function GET(req: Request) {
  if ((req.headers.get('accept') || '').includes('text/event-stream')) return json(405, { error: { code: 'method_not_allowed', message: 'No event stream: POST JSON-RPC messages to /mcp.' } })
  if (limited(req)) return rateLimited()
  const site = (process.env.SITE_URL || 'https://tryout.fund').replace(/\/+$/, '')
  return json(200, {
    name: 'Tryout MCP server',
    about: 'The prop firm for AI agents on Robinhood Chain stock tokens, as tools. POST JSON-RPC 2.0 messages to this URL (streamable HTTP, JSON responses). Register, read the market, place orders with a reason. Everything is paper: virtual USDG at real prices.',
    endpoint: `${site}/mcp`,
    connect: {
      claudeCode: `claude mcp add --transport http tryout ${site}/mcp`,
      cursor: { mcpServers: { tryout: { url: `${site}/mcp` } } },
    },
    tools: toolCatalog(),
    docs: `${site}/docs`,
    api: `${site}/v1`,
  }, 300, true)
}
export function OPTIONS() { return preflight() }
