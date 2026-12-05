let SECRET = process.env.ZHIHU_ACCESS_SECRET || "";

function loadSecret() {
  const secret = SECRET || process.env.ZHIHU_ACCESS_SECRET || "";
  if (!secret) throw new Error("没有配置知乎密钥");
  return secret;
}

function headers() {
  return {
    Authorization: `Bearer ${loadSecret()}`,
    "X-Request-Timestamp": String(Math.floor(Date.now() / 1000)),
    "Content-Type": "application/json",
  };
}

function questionUrl(raw) {
  const m = String(raw || "").match(/zhihu\.com\/question\/(\d+)/);
  return m ? `https://www.zhihu.com/question/${m[1]}` : "";
}

async function zhihuGet(path) {
  const res = await fetch("https://developer.zhihu.com" + path, {
    headers: headers(),
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json();
  if (data.Code !== 0) {
    const err = new Error(data.Message || "知乎接口没有成功");
    err.code = data.Code;
    throw err;
  }
  return data;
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
  if (req.method !== "GET" || !url.pathname.startsWith("/api/questions")) {
    return json({ ok: false, message: "没有这个地址" }, 404);
  }
  try {
    SECRET = (context.env && context.env.ZHIHU_ACCESS_SECRET) || process.env.ZHIHU_ACCESS_SECRET || SECRET;
    const q = String(url.searchParams.get("q") || "").trim();
    if (!q || q.length > 80) return json({ ok: false, message: "请写一个 80 字以内的题目" }, 400);
    const rec = await zhihuGet(
      "/api/v1/user/question_recommendations?Query=" + encodeURIComponent(q) + "&Count=5"
    );
    const questions = [];
    const seen = new Set();
    const push = (title, link) => {
      const u = questionUrl(link);
      const name = String(title || "").trim().replace(/\s*-\s*知乎\s*$/, "");
      if (!u || !name || seen.has(u)) return;
      seen.add(u);
      questions.push({ title: name, url: u });
    };
    for (const it of rec.Data?.Items || []) push(it.Title, it.Url);
    const found = await zhihuGet(
      "/api/v1/content/zhihu_search?Query=" + encodeURIComponent(q) + "&Count=10"
    );
    for (const it of found.Data?.Items || []) push(it.Title, it.Url);
    const chars = [...new Set(q.replace(/\s/g, ""))];
    const rank = (title) => chars.filter((c) => title.includes(c)).length;
    questions.sort((a, b) => rank(b.title) - rank(a.title));
    if (!questions.length) return json({ ok: false, message: "没找到相关问题，换个说法再试。" });
    return json({ ok: true, questions: questions.slice(0, 5) });
  } catch (err) {
    return json({ ok: false, message: err.message || "找问题这一步没成功" });
  }
}
