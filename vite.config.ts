import { defineConfig } from 'vitest/config'
import type { Plugin, ViteDevServer } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import type { IncomingMessage, ServerResponse } from 'node:http'

/** Dev only: serves /api/* from the same handlers Vercel runs, so `npm run dev` is the whole product. */
function localApi(): Plugin {
  return {
    name: 'local-api', apply: 'serve',
    configureServer(server: ViteDevServer) {
      process.env.ADMIN_TOKEN ??= 'dev-admin-token'
      if (!process.env.TWILIO_AUTH_TOKEN) process.env.ALLOW_UNSIGNED ??= '1'
      server.middlewares.use(async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
        const m = req.url?.match(/^\/api\/(voice|status|admin|health|tools\/[a-z_]+)(\?.*)?$/)
        if (!m) return next()
        try {
          const mod = await server.ssrLoadModule(m[1].startsWith('tools/') ? '/api/tools/[tool].ts' : `/api/${m[1]}.ts`)
          const method = (req.method ?? 'GET').toUpperCase()
          const chunks: Buffer[] = []; for await (const c of req) chunks.push(c as Buffer)
          const body = chunks.length && !['GET', 'HEAD'].includes(method) ? Buffer.concat(chunks) : undefined
          const host = req.headers.host ?? 'localhost:5173'
          const request = new Request(`http://${host}${req.url}`, { method, headers: req.headers as Record<string, string>, body })
          const handler = mod[method] as ((r: Request) => Promise<Response>) | undefined
          const out = handler ? await handler(request) : new Response('Method not allowed', { status: 405 })
          res.statusCode = out.status; out.headers.forEach((v, k) => res.setHeader(k, v)); res.end(Buffer.from(await out.arrayBuffer()))
        } catch (e) { console.error(e); res.statusCode = 500; res.end('Local API error: ' + (e instanceof Error ? e.message : String(e))) }
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), localApi()],
  test: { include: ['src/**/*.test.ts', 'server/**/*.test.ts'] },
})
