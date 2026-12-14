import { handleAdmin } from '../server/admin.js'
import { getDeps } from '../server/deps.js'
const h = (request: Request) => handleAdmin(request, getDeps())
export { h as GET, h as PUT, h as DELETE }
