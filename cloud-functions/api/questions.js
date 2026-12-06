let SECRET = process.env.ZHIHU_ACCESS_SECRET || "";
let budgetUntil = 0;

function timeLeft() {
  return budgetUntil - Date.now();
}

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

async function askModel(content) {
  const res = await fetch("https://developer.zhihu.com/v1/chat/completions", {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({
      model: "zhida-fast-1p5",
      stream: false,
      messages: [{ role: "user", content }],
    }),
    signal: AbortSignal.timeout(20000),
  });
  const data = await res.json();
  const msg = data.choices && data.choices[0] && data.choices[0].message;
  const text = (msg && (msg.content || msg.reasoning_content)) || "";
  if (!text || text.startsWith("我叫知乎直答")) throw new Error("直答没有按要求作答");
  return text;
}

async function orderByMeaning(q, questions) {
  const prompt = `用户输入：${q}
下面是搜到的知乎问题。按和用户想问的意思有多接近来排序，最接近的放第一。
不要按共有几个字来排。问的是同一件事、只是说法不同的，排在只是碰巧有相同词的前面。
如果用户问的是该不该、值不值得做某事，优先排「做还是不做、值不值得」的问法。不要把「先做 A 还是先做 B」排到「该不该做 A」前面，除非列表里没有更贴的。
标题必须逐字来自列表。
只输出 JSON：{"order":["原标题"]}

${questions.map((it) => it.title).join("\n")}`;
  const rank = (parsed) => {
  const byTitle = new Map(questions.map((it) => [it.title.replace(/\s/g, ""), it]));
  const out = [];
  const used = new Set();
  for (const title of Array.isArray(parsed.order) ? parsed.order : []) {
    const hit = byTitle.get(String(title).replace(/\s/g, ""));
    if (!hit || used.has(hit.url)) continue;
    used.add(hit.url);
    out.push(hit);
  }
  for (const it of questions) if (!used.has(it.url)) out.push(it);
  return out;
  };
  try {
    return rank(parseJson(await askModel(prompt)));
  } catch (err) {
    if (!badJson(err) || timeLeft() < 25000) throw err;
    return rank(parseJson(await askModel(prompt)));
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
  if (req.method !== "GET" || !url.pathname.startsWith("/api/questions")) {
    return json({ ok: false, message: "没有这个地址" }, 404);
  }
  try {
    budgetUntil = Date.now() + 100000;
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
    if (!questions.length) return json({ ok: false, message: "没找到相关问题，换个说法再试。" });
    let ranked = questions;
    try {
      ranked = await orderByMeaning(q, questions);
    } catch {
      /* 排序没判出来时，按接口原来的顺序，不再按共有几个字排 */
    }
    return json({ ok: true, questions: ranked.slice(0, 5) });
  } catch (err) {
    const raw = String((err && err.message) || "");
    const limited = /rate limit|too many|频繁|限流|30001/i.test(raw);
    const message = limited ? "人有点多，刘看山喘口气" : (/[A-Za-z]/.test(raw) ? "找问题这一步没成功" : (raw || "找问题这一步没成功"));
    return json({ ok: false, retry: limited, message });
  }
}
