// Starts the Vite dev server for the browser tests; returns its URL and a close function.
import { createServer } from 'vite'
export async function startServer(port = 5179) {
  const server = await createServer({ server: { port, strictPort: true, host: 'localhost' }, logLevel: 'error' })
  await server.listen()
  return { url: `http://localhost:${port}/`, close: () => server.close() }
}
