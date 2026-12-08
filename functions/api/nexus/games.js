export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const category = (url.searchParams.get("category") || "all").trim();
  const provider = (url.searchParams.get("provider") || "ALL").trim().toUpperCase();
  const query = (url.searchParams.get("q") || "").trim().toLowerCase();
  const page = Math.max(1, parseInt(url.searchParams.get("page") || "1", 10) || 1);
  const limit = Math.min(240, Math.max(12, parseInt(url.searchParams.get("limit") || "60", 10) || 60));

  let catalog = null;
  try {
    const catReq = new Request(url.origin + "/data/nexusggr_catalog.json");
    const res = env && env.ASSETS ? await env.ASSETS.fetch(catReq) : await fetch(catReq);
    if (res && res.ok) {
      catalog = await res.json();
    }
  } catch (e) {}

  if (!catalog || !Array.isArray(catalog.games)) {
    return new Response(JSON.stringify({ success: false, error: "Catalog not available" }), {
      status: 500,
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*"
      }
    });
  }

  const HOT_FEATURED_PRIORITY = [
    "aviator",
    "super ace",
    "gates of olympus",
    "sweet bonanza",
    "fortune gems",
    "money coming",
    "crazy time",
    "boxing king",
    "fortune tiger",
    "sugar rush",
    "big bass",
    "chicken road",
    "mines",
    "nexustrike",
    "nexusloto"
  ];

  function getHotScore(game) {
    const name = (game.game_name || "").toLowerCase();
    if (name === "aviator") return 2000;
    if (name === "super ace") return 1900;
    if (name === "gates of olympus") return 1800;
    if (name === "sweet bonanza") return 1700;
    if (name === "crazy time") return 1600;
    if (name === "fortune gems") return 1500;
    if (name === "money coming") return 1400;

    for (let i = 0; i < HOT_FEATURED_PRIORITY.length; i++) {
      if (name.includes(HOT_FEATURED_PRIORITY[i])) return 1000 - i * 10;
    }
    if (game.provider_code === "SPRIBE" || game.provider_code === "EVOLUTION") return 500;
    if (game.provider_code === "JILI" || game.provider_code === "PGSOFT" || game.provider_code === "PRAGMATIC") return 300;
    if (game.type === "SB" || game.type === "LT" || game.type === "FH") return 250;
    return 0;
  }

  let list = catalog.games;
  if (category && category !== "all" && category !== "hot") {
    list = list.filter((g) => (g.type || "").toLowerCase() === category.toLowerCase());
  }
  if (provider && provider !== "ALL") {
    list = list.filter((g) => (g.provider_code || "").toUpperCase() === provider);
  }
  if (query) {
    list = list.filter((g) =>
      (g.game_name || "").toLowerCase().includes(query) ||
      (g.provider_name || "").toLowerCase().includes(query) ||
      (g.provider_code || "").toLowerCase().includes(query) ||
      (g.game_code || "").toLowerCase().includes(query)
    );
  }
  if (category === "hot" && provider === "ALL" && !query) {
    list = [...list].sort((a, b) => getHotScore(b) - getHotScore(a));
  }

  const total = list.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const safePage = Math.min(page, totalPages);
  const offset = (safePage - 1) * limit;
  const items = list.slice(offset, offset + limit);

  return new Response(JSON.stringify({
    success: true,
    syncedAt: catalog.syncedAt,
    total,
    page: safePage,
    limit,
    totalPages,
    hasMore: offset + items.length < total,
    games: items
  }), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "public, max-age=60"
    }
  });
}
