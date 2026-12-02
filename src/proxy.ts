// Coming-soon mode (COMING_SOON=1 on the deployment): every page shows the /soon page and the public API and MCP answer
// 503. The engine keeps running underneath: the crons, the admin routes (scripts/launch.sh sets the CA through them) and
// the token feed stay open. With the mode off, /soon sends people home.
//   On / off: sh scripts/coming-soon.sh on|off
import { NextResponse, type NextRequest } from 'next/server'

export function proxy(req: NextRequest) {
  const p = req.nextUrl.pathname
  const soon = process.env.COMING_SOON === '1'
  if (!soon) return p === '/soon' ? NextResponse.redirect(new URL('/', req.url)) : NextResponse.next()
  if (p === '/soon' || p.startsWith('/api/cron/') || p.startsWith('/v1/admin/') || p === '/v1/token') return NextResponse.next()
  if (p.startsWith('/v1') || p.startsWith('/api/') || p === '/mcp') return NextResponse.json({ error: { code: 'coming_soon', message: 'Tryout opens soon.' } }, { status: 503, headers: { 'cache-control': 'no-store' } })
  return NextResponse.rewrite(new URL('/soon', req.url))
}

export const config = {
  matcher: ['/((?!_next/|og\\.png|icon\\.svg|apple-icon\\.png|favicon\\.ico|robots\\.txt|sitemap\\.xml).*)'],
}
