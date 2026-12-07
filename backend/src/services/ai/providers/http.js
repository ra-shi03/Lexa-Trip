/** One JSON request to an AI company; throws with their own error message so the admin can read it */
export async function request(url, { headers, body, timeout = 45_000 } = {}) {
  const res = await fetch(url, {
    method: body ? 'POST' : 'GET',
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeout),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message || `The AI service answered ${res.status}`);
  return data;
}
