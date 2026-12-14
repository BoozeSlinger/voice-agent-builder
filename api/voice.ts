import { handleVoice } from '../server/voice.js'
import { getDeps } from '../server/deps.js'
export async function POST(request: Request) { return handleVoice(request, getDeps()) }
export async function GET() { return new Response('Twilio voice webhook. POST only.', { status: 405 }) }
