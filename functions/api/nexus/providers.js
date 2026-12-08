export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);

  let catalog = null;
  try {
    const catReq = new Request(url.origin + "/data/nexusggr_catalog.json");
    const res = env && env.ASSETS ? await env.ASSETS.fetch(catReq) : await fetch(catReq);
    if (res && res.ok) {
      catalog = await res.json();
    }
  } catch (e) {}

  if (!catalog || !Array.isArray(catalog.providers)) {
    return new Response(JSON.stringify({ success: false, error: "Catalog not available" }), {
      status: 500,
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*"
      }
    });
  }

  const categoryCounts = { all: catalog.games.length };
  for (const g of catalog.games) {
    const t = g.type || "slot";
    categoryCounts[t] = (categoryCounts[t] || 0) + 1;
  }

  return new Response(JSON.stringify({
    success: true,
    syncedAt: catalog.syncedAt,
    totalGames: catalog.games.length,
    categoryCounts,
    providers: catalog.providers
  }), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "public, max-age=120"
    }
  });
}
