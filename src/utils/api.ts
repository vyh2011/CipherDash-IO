export function parseJsonBodyText<T>(
  rawText: string,
  contentType: string | null,
  status: number,
  ok: boolean
): T {
  const trimmed = rawText.trim();
  const isHtml =
    trimmed.startsWith('<!') ||
    trimmed.toLowerCase().startsWith('<html') ||
    (contentType !== null && contentType.toLowerCase().includes('text/html'));

  if (isHtml) {
    throw new Error(
      `API endpoint returned HTML instead of JSON (HTTP ${status}). Verify the backend server is running.`
    );
  }

  if (!trimmed) {
    if (!ok) {
      throw new Error(`Request failed with status ${status}.`);
    }
    throw new Error('Server returned an empty response.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new Error(`Invalid JSON response from server (HTTP ${status}).`);
  }

  if (!ok) {
    const errMsg =
      typeof parsed === 'object' &&
      parsed !== null &&
      'error' in parsed &&
      typeof (parsed as { error?: unknown }).error === 'string'
        ? (parsed as { error: string }).error
        : `Request failed with status ${status}.`;
    throw new Error(errMsg);
  }

  return parsed as T;
}

export async function apiGetJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal });
  const text = await response.text();
  return parseJsonBodyText<T>(
    text,
    response.headers.get('content-type'),
    response.status,
    response.ok
  );
}

export async function apiPostJson<T>(
  url: string,
  body?: unknown,
  signal?: AbortSignal
): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  });
  const text = await response.text();
  return parseJsonBodyText<T>(
    text,
    response.headers.get('content-type'),
    response.status,
    response.ok
  );
}
