const hits = new Map<string, number[]>();

/** A small in-memory limit per caller. Enough to stop a loop, not a determined crowd. */
export function allow(request: Request, bucket: string, max: number, windowMs: number): boolean {
  const who = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const key = `${bucket}:${who}`;
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= max) return false;
  recent.push(now);
  hits.set(key, recent);
  return true;
}

export function fail(status: number, error: string): Response {
  return Response.json({ error }, { status });
}

export async function body(request: Request): Promise<Record<string, unknown>> {
  try {
    const parsed = await request.json();
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function reason(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
