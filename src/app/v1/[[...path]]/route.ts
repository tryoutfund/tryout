import { dispatch } from '@/server/api'
import { preflight } from '@/server/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 30

type Ctx = { params: Promise<{ path?: string[] }> }
export async function GET(req: Request, ctx: Ctx) { return dispatch(req, (await ctx.params).path ?? []) }
export async function POST(req: Request, ctx: Ctx) { return dispatch(req, (await ctx.params).path ?? []) }
export function OPTIONS() { return preflight() }
