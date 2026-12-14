import { handleTools } from '../../server/tools.js'
import { getDeps } from '../../server/deps.js'
export async function POST(request: Request) { return handleTools(request, getDeps()) }
export async function GET() { return new Response('Tools webhook. POST only.', { status: 405 }) }
