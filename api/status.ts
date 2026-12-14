import { handleStatus } from '../server/voice.js'
import { getDeps } from '../server/deps.js'
export async function POST(request: Request) { return handleStatus(request, getDeps()) }
