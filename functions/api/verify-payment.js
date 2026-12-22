export async function onRequestPost(context) {
  const { request, env } = context;
  const authHeader = request.headers.get("authorization") || "";
  if (!authHeader.startsWith("Bearer ")) {
    return new Response(JSON.stringify({
      success: false,
      error: "Unauthorized: Bearer token required"
    }), {
      status: 401,
      headers: { "Content-Type": "application/json" }
    });
  }

  const backendUrl = String((env && env.NEXUS_BACKEND_URL) || "").trim().replace(/\/+$/, "");
  if (!backendUrl) {
    return new Response(JSON.stringify({
      success: false,
      error: "Payment verification backend unavailable"
    }), {
      status: 403,
      headers: { "Content-Type": "application/json" }
    });
  }

  const rawText = await request.text();
  try {
    const fwd = await fetch(`${backendUrl}/api/verify-payment`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": authHeader
      },
      body: rawText
    });
    const txt = await fwd.text();
    return new Response(txt, {
      status: fwd.status,
      headers: { "Content-Type": "application/json" }
    });
  } catch (_) {
    return new Response(JSON.stringify({
      success: false,
      error: "Upstream payment verification failed"
    }), {
      status: 502,
      headers: { "Content-Type": "application/json" }
    });
  }
}
