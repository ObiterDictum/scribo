type Handler = (request: Request) => Promise<Response>

const THIS_COMPUTER = ['localhost', '127.0.0.1', '[::1]']

/**
 * Turns away requests made by other websites open in the same browser, which
 * could otherwise reach the documents kept here. `hosts` names any other
 * addresses Scribo is served from.
 */
export function onlyFromHere(
  handler: Handler,
  hosts: readonly string[] = [],
): Handler {
  const allowed = [...THIS_COMPUTER, ...hosts.map((host) => host.trim())]
  return async (request) => {
    const { host, hostname } = new URL(request.url)
    const origin = request.headers.get('origin')
    const sameSite =
      origin === null || (URL.canParse(origin) && new URL(origin).host === host)
    if (allowed.includes(hostname) && sameSite) return handler(request)
    return new Response(
      `Scribo does not answer requests for ${hostname}. To allow it, add it to SCRIBO_HOSTS.`,
      { status: 403 },
    )
  }
}
