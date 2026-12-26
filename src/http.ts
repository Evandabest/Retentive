export async function fetchJson(url: string, init?: RequestInit): Promise<any> {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
  const body: any = await response.json().catch(() => ({}));
  if (!response.ok) {
    // Never include the URL: some carry tokens.
    const reason = body.error?.message ?? body.error_description ?? body.error ?? response.statusText;
    throw new Error(`HTTP ${response.status}: ${reason}`);
  }
  return body;
}
