let SECRET = process.env.ZHIHU_ACCESS_SECRET || "";
let cache = { at: 0, body: null };

function loadSecret() {
  const secret = SECRET || process.env.ZHIHU_ACCESS_SECRET || "";
  if (!secret) throw new Error("没有配置知乎密钥");
  return secret;
}

function questionUrl(raw) {
  const m = String(raw || "").match(/zhihu\.com\/question\/(\d+)/);
  return m ? `https://www.zhihu.com/question/${m[1]}` : "";
}

function score(title) {
  let s = 0;
  if (/该不该|值不值|有没有必要|有必要吗|要不要|还值得|如何看待|怎么看|为什么|是否值得|如何评价/.test(title)) s += 3;
  if (/吗/.test(title)) s += 1;
  if (/通报|去世|逝世|官宣|任命|获奖|首发|揭牌|暴雨|地震/.test(title)) s -= 3;
  return s;
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

export default async function onRequest(context) {
  const req = context.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || !url.pathname.startsWith("/api/hot")) {
    return json({ ok: false, message: "没有这个地址" }, 404);
  }
  try {
    SECRET = (context.env && context.env.ZHIHU_ACCESS_SECRET) || process.env.ZHIHU_ACCESS_SECRET || SECRET;
    if (cache.body && Date.now() - cache.at < 10 * 60 * 1000) return json({ ...cache.body, cached: true });
    const res = await fetch("https://developer.zhihu.com/api/v1/content/hot_list?Limit=30", {
      headers: {
        Authorization: `Bearer ${loadSecret()}`,
        "X-Request-Timestamp": String(Math.floor(Date.now() / 1000)),
        "Content-Type": "application/json",
      },
      signal: AbortSignal.timeout(15000),
    });
    const data = await res.json();
    if (data.Code !== 0) return json({ ok: false, message: "热榜暂时没取到，你可以自己出题。" });
    const seen = new Set();
    const items = [];
    (data.Data?.Items || []).forEach((it, index) => {
      const q = questionUrl(it.Url);
      const title = String(it.Title || "").trim();
      if (!q || !title || seen.has(q)) return;
      seen.add(q);
      items.push({ title, url: q, index, score: score(title) });
    });
    items.sort((a, b) => b.score - a.score || a.index - b.index);
    const body = {
      ok: true,
      items: items.slice(0, 8).map(({ title, url }) => ({ title, url })),
    };
    if (!body.items.length) return json({ ok: false, message: "热榜里暂时没有能开打的问题，你可以自己出题。" });
    cache = { at: Date.now(), body };
    return json(body);
  } catch (err) {
    return json({ ok: false, message: "热榜暂时没取到，你可以自己出题。" });
  }
}
