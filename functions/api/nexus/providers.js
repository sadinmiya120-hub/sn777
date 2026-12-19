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
    catalog = { syncedAt: "", providers: [], games: [] };
  }

  const FISHING_NAME_RE = /\b(fish\w*|fisher\w*|fisherman|fishing|fishin|bass|bassin|marlin|salmon|trout|pike|shark\w*|carp|crab\w*|lobster|tuna|piranha|octopus|harpoon|hook the fortune|catch the luck|greatest catch|big catch|a big catch|deep sea)\b/i;
  const LOTTERY_NAME_RE = /\b(lotter\w*|lotto|keno\w*|bingo\w*|scratch\w*|lucky ball|power balls|lava balls|3 numbers|lucky loot|animalitos|thunder ball)\b/i;
  const SPORT_EXCLUDE_RE = /\b(keno|lucky loot|animalitos|spin and win|3 golden baskets)\b/i;
  const SPORT_NAME_RE = /\b(cricket\w*|football\w*|soccer\w*|basket\w*|baseball|tennis|golf|hockey|rugby|boxing|ufc|mma|horse\s*rac\w*|greyhound\w*|motor\s*rac\w*|turf|vfl|penalty|striker|champions\s*cup|world\s*cup|ipl|t20|archery|table\s*tennis|futsal|kabaddi|golden\s*goal|hot\s*soccer|diamond\s*plus\s*football|muay\s*thai|knockout\s*wins|goal\s*kings|the\s*kickoff|pengu\s*sport|gold\s*cup)\b/i;
  const categoryCounts = { all: catalog.games.length };
  let fhCount = 0;
  let ltCount = 0;
  let sbCount = 0;
  for (const g of catalog.games) {
    const t = (g.type || "slot").toLowerCase();
    const nm = g.game_name || "";
    const pv = (g.provider_code || "").toUpperCase();
    categoryCounts[t] = (categoryCounts[t] || 0) + 1;
    if (t === "fh" || t === "fishing" || t === "fish" || (t === "slot" && FISHING_NAME_RE.test(nm))) {
      fhCount += 1;
    }
    if (t === "lt" || t === "lottery" || t === "lotto" || (t === "slot" && LOTTERY_NAME_RE.test(nm))) {
      ltCount += 1;
    }
    if (!SPORT_EXCLUDE_RE.test(nm) && (t === "sb" || t === "sport" || t === "sports" || t === "sportsbook" || pv === "KIRON" || SPORT_NAME_RE.test(nm))) {
      sbCount += 1;
    }
  }
  if (categoryCounts.crash) {
    categoryCounts["MN"] = categoryCounts.crash;
  }
  if (fhCount > 0) {
    categoryCounts["FH"] = fhCount;
    categoryCounts["fishing"] = fhCount;
  }
  if (ltCount > 0) {
    categoryCounts["LT"] = ltCount;
    categoryCounts["lottery"] = ltCount;
  }
  if (sbCount > 0) {
    categoryCounts["SB"] = sbCount;
    categoryCounts["sport"] = sbCount;
    categoryCounts["sports"] = sbCount;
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
