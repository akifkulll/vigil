/**
 * The API under the web app's own origin (#435). The browser calls `/v1/...` here; this forwards it to the API at
 * `VIGIL_API_URL` (read on each request, so the Docker image needs no rebuild for another address), streaming the
 * answer back, server-sent events included.
 */
import { DEFAULT_API_URL, proxyApiRequest } from "../../../lib/api.ts";

export const dynamic = "force-dynamic";

function handle(request: Request): Promise<Response> {
  return proxyApiRequest(request, process.env.VIGIL_API_URL || DEFAULT_API_URL, fetch);
}

export { handle as DELETE, handle as GET, handle as HEAD, handle as POST, handle as PUT };
