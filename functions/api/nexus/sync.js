export async function onRequestPost(context) {
  const { request, env } = context;
  const url = new URL(request.url);

  let catalog = null;
  try {
    const catReq = new Request(url.origin + "/data/nexusggr_catalog.json");
    const res = env && env.ASSETS ? await env.ASSETS.fetch(catReq) : await fetch(catReq);
    if (res && res.ok) {
      catalog = await res.json();
    }
  } catch (_e) {}

  if (!catalog || !Array.isArray(catalog.games)) {
    return new Response(JSON.stringify({ success: false, error: "Catalog not available" }), {
      status: 500,
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*"
      }
    });
  }

  return new Response(JSON.stringify({
    success: true,
    cached: true,
    syncedAt: catalog.syncedAt,
    providerCount: Array.isArray(catalog.providers) ? catalog.providers.length : 0,
    gameCount: catalog.games.length
  }), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "no-store"
    }
  });
}

export async function onRequestOptions() {
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type"
    }
  });
}
