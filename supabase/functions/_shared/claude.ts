// Appels à l'API Claude (lecture des captures de tickets, analyses de match).
export function hasClaudeKey(): boolean {
  return !!Deno.env.get("ANTHROPIC_API_KEY");
}

export function claudeModel(): string {
  return Deno.env.get("CLAUDE_MODEL") ?? "claude-haiku-5-5";
}

export async function callClaude(body: Record<string, unknown>): Promise<any> {
  const key = Deno.env.get("ANTHROPIC_API_KEY");
  if (!key) throw new Error("Clé Claude absente (secret ANTHROPIC_API_KEY)");
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": key,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify({ model: claudeModel(), ...body }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error("Claude : " + (data?.error?.message ?? res.status));
  return data;
}

export function toolInput(data: any, name: string): any {
  const block = (data?.content ?? []).find((c: any) => c.type === "tool_use" && c.name === name);
  return block?.input ?? null;
}

export function textOf(data: any): string {
  return (data?.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n").trim();
}
