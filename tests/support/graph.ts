/** Graph API simulada: somente dados sintéticos, em 127.0.0.1. */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export const GRAPH_TOKEN = "token-artificial-de-pagina";
export const PAGE_ID = "780000000000001";

export const fakeLead = (id: string, fields: Record<string, string>, extra: Record<string, unknown> = {}) => ({
  id,
  created_time: "2026-06-01T10:00:00+0000",
  field_data: Object.entries(fields).map(([name, value]) => ({ name, values: [value] })),
  ...extra,
});

export async function startGraph() {
  const leads = new Map<string, object>();
  const forms = new Map<string, object[]>();
  /** Páginas do usuário do sistema: cada uma com o seu token e os seus formulários. */
  const pages = new Map<string, { token: string; forms: { id: string; name: string }[] }>();
  const failures = new Map<string, { status: number; code: number }>();
  const requests: URL[] = [];
  let base = "";

  const server = createServer((request, response) => {
    const url = new URL(request.url!, base);
    requests.push(url);
    const reply = (status: number, body: object) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    };
    const [version, id, edge] = url.pathname.split("/").filter(Boolean);
    const token = url.searchParams.get("access_token")!;
    if ((token !== GRAPH_TOKEN && ![...pages.values()].some((p) => p.token === token)) || version !== "v27.0") return reply(400, { error: { code: 190 } });
    const failure = failures.get(id!);
    if (failure) return reply(failure.status, { error: { code: failure.code, message: `falha com ${url}` } });

    const page = pages.get(id!);
    if (page && !edge) return reply(200, { id, access_token: page.token });
    if (page && edge === "leadgen_forms") return token === page.token ? reply(200, { data: page.forms }) : reply(403, { error: { code: 210 } });
    const owner = [...pages.values()].find((p) => p.forms.some((f) => f.id === id));
    if (owner && owner.token !== token) return reply(403, { error: { code: 10 } });

    if (edge === "leads") {
      const all = forms.get(id!) ?? [];
      const offset = Number(url.searchParams.get("after") ?? 0);
      const next = offset + 2 < all.length ? `${base}/v27.0/${id}/leads?access_token=${token}&after=${offset + 2}` : undefined;
      return reply(200, { data: all.slice(offset, offset + 2), paging: { next } });
    }
    const lead = leads.get(id!);
    return lead ? reply(200, lead) : reply(404, { error: { code: 100 } });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return { url: base, leads, forms, pages, failures, requests, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}
