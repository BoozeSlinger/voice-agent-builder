import { handleHealth } from '../server/admin.js'
import { getDeps } from '../server/deps.js'
export async function GET() { return handleHealth(getDeps()) }
