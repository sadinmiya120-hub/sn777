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
    catalog = { syncedAt: "", providers: [], games: [] };
  }

  const HOT_EXACT_RANK = [
    ["aviator", "SPRIBE", 2000],
    ["super ace", "JILI", 1990],
    ["777 strike", "REDTIGER", 1980],
    ["money coming 2", "JILI", 1970],
    ["wild hop & drop", "PRAGMATIC", 1960],
    ["chicken road bonus", "INOUT", 1950],
    ["pilot chicken", "SPRIBE", 1940],
    ["dice", "SPRIBE", 1930],
    ["keno", "SPRIBE", 1920],
    ["mini-roulette", "SPRIBE", 1910],
    ["american roulette", "EVOLUTION", 1900],
    ["emperor roulette", "EVOLUTION", 1890],
    ["immersive roulette", "EVOLUTION", 1880],
    ["football studio roulette", "EVOLUTION", 1870],
    ["roulette", "EVOLUTION", 1860],
    ["vip roulette", "EVOLUTION", 1850],
    ["gold vault roulette", "EVOLUTION", 1840],
    ["gates of olympus", "PRAGMATIC", 1830],
    ["sweet bonanza", "PRAGMATIC", 1820],
    ["gates of olympus 1000", "PRAGMATIC", 1810],
    ["sweet bonanza 1000", "PRAGMATIC", 1800],
    ["sugar rush 1000", "PRAGMATIC", 1790],
    ["starlight princess 1000", "PRAGMATIC", 1780],
    ["lightning roulette", "EVOLUTION", 1770],
    ["mines", "SPRIBE", 1760],
    ["plinko", "SPRIBE", 1750],
    ["fortune gems 3", "JILI", 1740],
    ["fortune gems 2", "JILI", 1730],
    ["fortune gem (1)", "JILI", 1720],
    ["super ace deluxe", "JILI", 1710],
    ["mega ace", "JILI", 1700],
    ["boxing king", "JILI", 1690],
    ["charge buffalo", "JILI", 1680],
    ["golden empire", "JILI", 1670],
    ["crazy 777", "JILI", 1660],
    ["crazy777 2", "JILI", 1650],
    ["chicken road 2.0", "INOUT", 1640],
    ["chicken road", "INOUT", 1630],
    ["chicken road gold", "INOUT", 1620],
    ["fortune tiger", "PGSOFT", 1610],
    ["mahjong ways 2", "PGSOFT", 1600],
    ["mahjong ways", "PGSOFT", 1590],
    ["wild bandito", "PGSOFT", 1580],
    ["wild bounty showdown", "PGSOFT", 1570],
    ["treasures of aztec", "PGSOFT", 1560],
    ["fortune ox", "PGSOFT", 1550],
    ["lucky neko", "PGSOFT", 1540],
    ["sugar rush", "PRAGMATIC", 1530],
    ["starlight princess", "PRAGMATIC", 1520],
    ["big bass bonanza", "PRAGMATIC", 1510],
    ["big bass splash", "PRAGMATIC", 1500],
    ["zeus vs hades - gods of war", "PRAGMATIC", 1490],
    ["sweet bonanza pop", "FATPANDA", 1480],
    ["wanted dead or a wild", "HACKSAW", 1470],
    ["le bandit", "HACKSAW", 1460]
  ];

  const HOT_FEATURED_PRIORITY = [
    "gates of olympus",
    "sweet bonanza",
    "fortune gems",
    "super ace",
    "boxing king",
    "fortune tiger",
    "mahjong ways",
    "sugar rush",
    "starlight princess",
    "big bass",
    "chicken road",
    "mines",
    "plinko",
    "nexustrike",
    "nexusloto"
  ];

  function getHotScore(game) {
    const name = (game.game_name || "").toLowerCase();
    const prov = (game.provider_code || "").toUpperCase();
    for (let i = 0; i < HOT_EXACT_RANK.length; i++) {
      const [targetName, targetProv, score] = HOT_EXACT_RANK[i];
      if (name === targetName && (!targetProv || prov === targetProv)) return score;
    }

    for (let i = 0; i < HOT_FEATURED_PRIORITY.length; i++) {
      if (name.includes(HOT_FEATURED_PRIORITY[i])) return 1000 - i * 10;
    }
    if (prov === "SPRIBE" || prov === "EVOLUTION") return 500;
    if (prov === "JILI" || prov === "PGSOFT" || prov === "PRAGMATIC") return 300;
    if (game.type === "SB" || game.type === "LT" || game.type === "FH") return 250;
    return 0;
  }

  let list = catalog.games;
  const catLower = category.toLowerCase();
  if (catLower && catLower !== "all" && catLower !== "hot") {
    if (catLower === "mn" || catLower === "crash") {
      list = list.filter((g) => {
        const gt = (g.type || "").toLowerCase();
        return gt === "crash" || gt === "mn";
      });
    } else if (catLower === "live" || catLower === "casino") {
      list = list.filter((g) => {
        const gt = (g.type || "").toLowerCase();
        return gt === "live" || gt === "casino";
      });
    } else {
      list = list.filter((g) => (g.type || "").toLowerCase() === catLower);
    }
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
  if ((catLower === "hot" || catLower === "mn" || catLower === "crash" || catLower === "live") && provider === "ALL" && !query) {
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
