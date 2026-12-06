let SECRET = process.env.ZHIHU_ACCESS_SECRET || "";
let cache = { at: 0, body: null };
let budgetUntil = 0;

function timeLeft() {
  return budgetUntil - Date.now();
}

function loadSecret() {
  const secret = SECRET || process.env.ZHIHU_ACCESS_SECRET || "";
  if (!secret) throw new Error("没有配置知乎密钥");
  return secret;
}

function questionUrl(raw) {
  const m = String(raw || "").match(/zhihu\.com\/question\/(\d+)/);
  return m ? `https://www.zhihu.com/question/${m[1]}` : "";
}

function parseJson(text) {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("直答没有返回能用的结果");
  const slice = text.slice(start, end + 1);
  try {
    return JSON.parse(slice);
  } catch {
    try {
      return JSON.parse(slice.replace(/,\s*([}\]])/g, "$1"));
    } catch {
      throw new Error("直答没有返回能用的结果");
    }
  }
}

function badJson(err) {
  return String((err && err.message) || "") === "直答没有返回能用的结果";
}

async function askModel(content, once) {
  let last = "直答没有按要求作答";
  const tries = once ? 1 : 2;
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      const res = await fetch("https://developer.zhihu.com/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${loadSecret()}`,
          "X-Request-Timestamp": String(Math.floor(Date.now() / 1000)),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: "zhida-fast-1p5",
          stream: false,
          messages: [{ role: "user", content }],
        }),
        signal: AbortSignal.timeout(25000),
      });
      const data = await res.json();
      const msg = data.choices && data.choices[0] && data.choices[0].message;
      const text = (msg && (msg.content || msg.reasoning_content)) || "";
      if (text && !text.startsWith("我叫知乎直答")) return text;
      last = data.Message || data.message || last;
    } catch (err) {
      last = err.message || last;
    }
    if (attempt === 0 && !once) await new Promise((r) => setTimeout(r, 4000));
  }
  throw new Error(last);
}

async function keepDebatable(titles) {
  const prompt = `下面是知乎热榜。只留下回答里会分成明显几派、可以吵起来的问题。
不要因为标题里有「如何看待」「如何评价」「意味着什么」「值得关注」就留下。
这些不要留：票房战报、股价和币价、谁宣布开工或建厂、试验成功、讣告、事故经过、产品发布。
可以留：该不该、值不值、有没有道理、两难怎么选，而且不是在播报一条刚发生的新闻。
不够就少留，不要凑满。标题必须逐字来自列表。
只输出 JSON：{"keep":["原标题"]}

${titles.map((t, i) => `${i + 1}. ${t}`).join("\n")}`;
  const picked = (parsed) => {
    const wanted = new Set((Array.isArray(parsed.keep) ? parsed.keep : []).map((t) => String(t).replace(/\s/g, "")));
    return titles.filter((t) => wanted.has(t.replace(/\s/g, "")));
  };
  try {
    return picked(parseJson(await askModel(prompt)));
  } catch (err) {
    if (!badJson(err) || timeLeft() < 30000) throw err;
    return picked(parseJson(await askModel(prompt, true)));
  }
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
    budgetUntil = Date.now() + 100000;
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
      items.push({ title, url: q, index });
    });
    items.sort((a, b) => a.index - b.index);
    let kept = [];
    try {
      const allow = new Set(await keepDebatable(items.map((it) => it.title)));
      kept = items.filter((it) => allow.has(it.title));
    } catch {
      return json({ ok: false, message: "热榜暂时没判出来，你可以自己出题。" });
    }
    const body = {
      ok: true,
      items: kept.slice(0, 8).map(({ title, url }) => ({ title, url })),
    };
    if (!body.items.length) return json({ ok: false, message: "热榜里暂时没有能开打的问题，你可以自己出题。" });
    cache = { at: Date.now(), body };
    return json(body);
  } catch (err) {
    return json({ ok: false, message: "热榜暂时没取到，你可以自己出题。" });
  }
}
