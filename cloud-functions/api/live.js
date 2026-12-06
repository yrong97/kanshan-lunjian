import { createHmac, timingSafeEqual } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";

let SECRET = process.env.ZHIHU_ACCESS_SECRET || "";
const reqStore = new AsyncLocalStorage();
const splitCache = new Map();
const inflight = new Map();
const CACHE_MS = 30 * 60 * 1000;
const gate = { active: 0, hiActive: 0, hi: [], lo: [] };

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

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function storeOf() {
  return reqStore.getStore() || { budgetUntil: Date.now() + 90000, drill: false, low: false };
}

function timeLeft() {
  return storeOf().budgetUntil - Date.now();
}

function busyError() {
  const err = new Error("人有点多，刘看山喘口气");
  err.retry = true;
  return err;
}

function zhError(message) {
  const text = String(message || "");
  if (!text || /[A-Za-z]/.test(text)) return "这一步没做成，请再试一次";
  return text;
}

function pump() {
  while (gate.active < 2 && gate.hi.length) startJob(gate.hi, true);
  if (gate.hiActive === 0 && gate.hi.length === 0 && gate.active === 0 && gate.lo.length) startJob(gate.lo, false);
}

function startJob(queue, hi) {
  const job = queue.shift();
  gate.active += 1;
  if (hi) gate.hiActive += 1;
  Promise.resolve()
    .then(job)
    .finally(() => {
      gate.active -= 1;
      if (hi) gate.hiActive -= 1;
      pump();
    });
}

function withSlot(work, low) {
  return new Promise((resolve, reject) => {
    const job = () => {
      try {
        return Promise.resolve(work()).then(resolve, reject);
      } catch (err) {
        reject(err);
      }
    };
    (low ? gate.lo : gate.hi).push(job);
    pump();
  });
}

async function zhihuGet(path) {
  const waits = [4000, 8000];
  let last = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) {
      const wait = waits[attempt - 1];
      if (timeLeft() < wait + 5000) break;
      await sleep(wait);
    }
    if (timeLeft() < 5000) break;
    const timeout = Math.min(20000, Math.max(3000, timeLeft() - 1000));
    const res = await fetch("https://developer.zhihu.com" + path, {
      headers: headers(),
      signal: AbortSignal.timeout(timeout),
    });
    const data = await res.json().catch(() => ({}));
    if (data.Code === 0) return data;
    last = data;
    if (!rateLimited(data, data.Message || data.message)) break;
  }
  if (rateLimited(last, last && (last.Message || last.message))) throw busyError();
  throw new Error("知乎这会儿没取到内容");
}

function cleanQuestionUrl(raw) {
  const m = String(raw || "").match(/^https?:\/\/(?:www\.)?zhihu\.com\/question\/(\d+)/);
  return m ? `https://www.zhihu.com/question/${m[1]}` : "";
}

function signItems(items) {
  const h = createHmac("sha256", loadSecret());
  for (const it of items) h.update(`${it.rid}\n${it.url}\n${it.text}\n`);
  return h.digest("hex");
}

function sigOk(items, sig) {
  const a = Buffer.from(signItems(items));
  const b = Buffer.from(String(sig || ""), "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

function cleanName(raw) {
  const name = String(raw || "").replace(/\s/g, "").replace(/[「」“”‘’"']/g, "").replace(/派$/, "");
  return name.slice(0, 6);
}

function rateLimited(data, last) {
  const blob = `${last || ""} ${data && (data.Message || data.message || "")} ${data && data.error && (data.error.message || data.error.code || "")}`;
  return /rate limit|too many|频繁|限流/i.test(blob) || data?.Code === 30001;
}

async function askModel(content) {
  const store = storeOf();
  const low = !!store.low;
  return withSlot(async () => {
    if (store.drill) throw busyError();
    const waits = low ? [4000] : [4000, 8000, 12000];
    const attempts = low ? 2 : 4;
    let limited = false;
    for (let attempt = 0; attempt < attempts; attempt++) {
      if (attempt > 0) {
        const wait = waits[attempt - 1];
        if (timeLeft() < wait + 8000) break;
        await sleep(wait);
      }
      if (timeLeft() < 8000) break;
      const timeout = Math.min(18000, Math.max(4000, timeLeft() - 2000));
      try {
        const res = await fetch("https://developer.zhihu.com/v1/chat/completions", {
          method: "POST",
          headers: headers(),
          body: JSON.stringify({
            model: "zhida-fast-1p5",
            stream: false,
            messages: [{ role: "user", content }],
          }),
          signal: AbortSignal.timeout(timeout),
        });
        const data = await res.json().catch(() => ({}));
        const msg = data.choices && data.choices[0] && data.choices[0].message;
        const text = (msg && (msg.content || msg.reasoning_content)) || "";
        if (text && !text.startsWith("我叫知乎直答")) return text;
        const raw = data.Message || (data.error && data.error.message) || data.message || "";
        limited = rateLimited(data, raw) || res.status === 429;
        if (!limited) break;
      } catch (err) {
        limited = true;
        if (timeLeft() < 8000) break;
      }
    }
    if (limited) throw busyError();
    throw new Error("直答这会儿没答上来");
  }, low);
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

async function fetchAnswers(questionUrl) {
  const items = [];
  let offset = 0;
  for (let page = 0; page < 4 && items.length < 50; page++) {
    const data = await zhihuGet(
      `/api/v1/content/question_answers?QuestionUrl=${encodeURIComponent(questionUrl)}&Offset=${offset}&Limit=50`
    );
    for (const it of data.Data?.Items || []) {
      const text = String(it.Summary || "").trim().slice(0, 800);
      const answerUrl = String(it.Url || "").split("?")[0];
      if (text.length < 20 || !/zhihu\.com\/question\/\d+\/answer\/\d+/.test(answerUrl)) continue;
      items.push({
        rid: `A${String(items.length + 1).padStart(2, "0")}`,
        url: answerUrl,
        text,
        token: String(it.ContentToken || (answerUrl.match(/answer\/(\d+)/) || [])[1] || ""),
        author: "",
        voteup: null,
      });
      if (items.length >= 50) break;
    }
    const paging = data.Data?.Paging || {};
    if (items.length >= 50 || paging.IsEnd) break;
    if (paging.NextOffset == null || paging.NextOffset === offset) break;
    offset = paging.NextOffset;
  }
  return items;
}

function readItems(raw) {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 100) return null;
  const items = [];
  const seen = new Set();
  for (const it of raw) {
    const rid = String(it?.rid || "");
    const url = String(it?.url || "").split("?")[0];
    const text = String(it?.text || "");
    if (!/^A\d\d$/.test(rid) || seen.has(rid)) return null;
    if (!/^https:\/\/(?:www\.)?zhihu\.com\/question\/\d+\/answer\/\d+$/.test(url)) return null;
    if (text.length < 20 || text.length > 2000) return null;
    seen.add(rid);
    items.push({
      rid,
      url,
      text,
      token: String(it.token || (url.match(/answer\/(\d+)/) || [])[1] || ""),
      author: "",
      voteup: null,
    });
  }
  return items;
}

function badJson(err) {
  return String((err && err.message) || "") === "直答没有返回能用的结果";
}

function missError() {
  const err = new Error("这道题刘看山没接住，换一题试试");
  err.home = true;
  return err;
}

async function askJson(prompt) {
  try {
    return parseJson(await askModel(prompt));
  } catch (err) {
    if (err && (err.retry || err.quota || err.home)) throw err;
    if (!badJson(err)) return parseJson(await askModel(prompt + "\n只输出 JSON，不要解释。"));
    if (timeLeft() < 25000) throw missError();
    try {
      return parseJson(await askModel(prompt));
    } catch (again) {
      if (again && (again.retry || again.quota)) throw again;
      if (badJson(again)) throw missError();
      throw again;
    }
  }
}

function readDirections(parsed) {
  const raw = parsed.directions || parsed.sides || parsed.groups || [];
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    const src = typeof item === "string" ? { name: item } : item || {};
    const name = cleanName(src.name || src.side || src.label || "");
    if (name.length < 2 || name === "没表态" || seen.has(name)) continue;
    seen.add(name);
    const pole = ["正", "反", "看情况"].includes(src.pole) ? src.pole : "";
    out.push({
      id: `D${out.length + 1}`,
      name,
      hint: String(src.hint || src.idea || "").replace(/\s+/g, "").slice(0, 30),
      pole,
    });
    if (out.length >= 5) break;
  }
  return out;
}

async function defineDirections(title, items) {
  const lines = items.map((it) => `${it.rid} ${it.text.replace(/\s+/g, " ").slice(0, 90)}`).join("\n");
  const prompt = `问题：${title}
下面是这道知乎题的全部回答摘要。请先通读，再定大方向。不要给每一条单独起名字。

规则：
- 二选一（该不该、值不值、有没有必要、要不要、值得吗）一般只定 2 个对立方向。只有不少人明确说要分人、分处境，才把「看情况」单列。二选一的每个方向必须带 pole，只能是：正、反、看情况。
- 开放题（如何看待、为什么、怎么办、怎么看）按回答里真正出现的角度定 2 到 5 个方向，pole 留空。
- 方向名 2 到 6 个字，不要带「派」，必须来自这些回答的实际立场。没有人这么说的方向不要写，不许编造对立面。真的几乎一边倒，就只写实际有的方向。
只输出 JSON：{"directions":[{"name":"方向名","pole":"正","hint":"这一派在说什么"}]}

${lines}`;
  return readDirections(await askJson(prompt));
}

async function classifyAll(title, items, directions) {
  const menu = directions.map((d) => `${d.id}=${d.name}`).join("，");
  const lines = items.map((it) => `${it.rid} ${it.text.replace(/\s+/g, " ").slice(0, 70)}`).join("\n");
  const prompt = `问题：${title}
大方向已经定死，每条回答只能归入其中一个：${menu}。
玩梗、跑题、完全没回答这道题的，标「没表态」。有明确立场的不要标没表态，也不要新起名字。
只输出 JSON：{"labels":[{"rid":"A01","id":"D1"}]}

${lines}`;
  const parsed = await askJson(prompt);
  const byId = new Map(directions.map((d) => [d.id, d]));
  const byName = new Map(directions.map((d) => [d.name, d]));
  const map = new Map();
  for (const row of Array.isArray(parsed.labels) ? parsed.labels : []) {
    const rid = String(row.rid || "");
    if (!/^A\d\d$/.test(rid)) continue;
    const key = String(row.id || row.side || row.name || "").replace(/\s/g, "").replace(/派$/, "");
    if (!key || /没表态|跑题|无关|弃权/.test(key)) {
      map.set(rid, null);
      continue;
    }
    map.set(rid, byId.get(key) || byName.get(key) || byName.get(cleanName(key)) || null);
  }
  const missing = items.filter((it) => !map.has(it.rid));
  if (missing.length && missing.length < items.length) {
    const again = await askJson(
      `问题：${title}\n只给这些还没归类的回答归类，只能选：${menu}，或「没表态」。不要新起名字。\n只输出 JSON：{"labels":[{"rid":"A01","id":"D1"}]}\n\n${missing.map((it) => `${it.rid} ${it.text.replace(/\s+/g, " ").slice(0, 70)}`).join("\n")}`
    );
    for (const row of Array.isArray(again.labels) ? again.labels : []) {
      const rid = String(row.rid || "");
      const key = String(row.id || row.side || row.name || "").replace(/\s/g, "").replace(/派$/, "");
      if (!/^A\d\d$/.test(rid) || map.has(rid)) continue;
      if (!key || /没表态|跑题|无关|弃权/.test(key)) map.set(rid, null);
      else map.set(rid, byId.get(key) || byName.get(key) || byName.get(cleanName(key)) || null);
    }
  }
  return map;
}

let searchBudget = 0;

async function ensureAuthor(item) {
  if (item.author || item._tried || searchBudget <= 0) return item;
  item._tried = true;
  const compact = item.text.replace(/\s+/g, "");
  const snips = [];
  if (compact.length >= 12) snips.push(compact.slice(0, 16));
  for (const q of snips) {
    if (searchBudget <= 0) break;
    searchBudget -= 1;
    try {
      const u = new URL("https://developer.zhihu.com/api/v1/content/zhihu_search");
      u.searchParams.set("Query", q);
      u.searchParams.set("Count", "5");
      const data = await zhihuGet(u.pathname + u.search);
      const hit = (data.Data?.Items || []).find((it) => item.token && String(it.Url || "").includes(item.token));
      if (hit && String(hit.AuthorName || "").trim()) {
        item.author = String(hit.AuthorName).trim();
        item.voteup = Number(hit.VoteUpCount || 0);
        return item;
      }
    } catch {
      /* 这一条对不上就试下一条 */
    }
  }
  return item;
}

function pickQuote(text) {
  const raw = String(text || "").trim();
  const parts = raw.split(/(?<=[。！？])/).map((s) => s.trim()).filter((s) => s.replace(/\s+/g, "").length >= 20 && s.length <= 150);
  const picked = parts.find((s) => /\d/.test(s)) || parts[0];
  if (picked && raw.includes(picked)) return picked;
  const slice = raw.slice(0, 120).trim();
  if (slice.replace(/\s+/g, "").length >= 20 && raw.includes(slice)) return slice;
  return "";
}

function quoteType(quote) {
  if (/\d/.test(quote)) return "数据";
  if (/我说|我曾|我在|我是|我有|我去|我考|我买|我读/.test(quote)) return "亲身经历";
  if (/大学|研究院|报告|统计局|官方/.test(quote)) return "权威";
  return "类比";
}

function titleOf(type, quote) {
  const head = String(quote || "").replace(/[「」“”‘’\s，。！？、：]/g, "").slice(0, 6);
  if (head.length >= 4) return head;
  if (type === "数据") return "数字这一招";
  if (type === "亲身经历") return "亲历这一招";
  return "原话这一招";
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}

function stripWrap(s) {
  return String(s || "").trim().replace(/^[「“"']+|[」”"']+$/g, "").trim();
}

function exactSlice(text, compactNeedle) {
  const folded = text.replace(/\s+/g, "");
  const start = folded.indexOf(compactNeedle);
  if (start < 0) return "";
  let compactPos = 0;
  let startOrig = -1;
  let endOrig = -1;
  for (let i = 0; i < text.length; i++) {
    if (/\s/.test(text[i])) continue;
    if (compactPos === start) startOrig = i;
    compactPos += 1;
    if (compactPos === start + compactNeedle.length) {
      endOrig = i + 1;
      break;
    }
  }
  if (startOrig < 0 || endOrig < 0) return "";
  return text.slice(startOrig, endOrig).trim();
}

function quoteIn(text, raw) {
  const quote = stripWrap(raw).replace(/\s+/g, " ").trim();
  if (quote.length < 20 || quote.length > 150) return "";
  if (text.includes(quote)) return quote;
  const compact = quote.replace(/\s+/g, "");
  if (compact.length < 20) return "";
  const slice = exactSlice(text, compact);
  if (!slice || slice.length < 20 || slice.length > 150 || !text.includes(slice)) return "";
  if (slice.replace(/\s+/g, "") !== compact) return "";
  return slice;
}

function checkNote(author) {
  return author
    ? { 引句原文可搜到: true, 答主和链接一致: true, 人工判读: "程序逐字核对通过，未做人工改判" }
    : { 引句原文可搜到: true, 答主和链接一致: false, 人工判读: "答主没对上，按知乎答主展示，引句仍在摘要里逐字核对通过" };
}

function moveTitle(raw, quote) {
  const name = String(raw || "").replace(/\s/g, "").replace(/[「」“”‘’"'，。！？、：]/g, "");
  if (name.length < 2 || name.length > 8) return "";
  const head = String(quote || "").replace(/[\s「」“”‘’"'，。！？、：]/g, "").slice(0, name.length);
  if (name === head) return "";
  return name;
}

function secretFrom(member, quote, extra) {
  const type = ["数据", "亲身经历", "类比", "权威"].includes(extra && extra.type) ? extra.type : quoteType(quote);
  const titled = moveTitle(extra && extra.title, quote);
  const title = titled || (type === "数据" ? "数字这一招" : type === "亲身经历" ? "亲历这一招" : type === "权威" ? "出处这一招" : "原话这一招");
  const point = String((extra && extra.point) || "").replace(/\s+/g, "").slice(0, 18) || quote.replace(/\s+/g, "").slice(0, 18);
  return {
    title,
    point,
    type,
    killer: false,
    quote,
    rid: member.rid,
    author: member.author || "知乎答主",
    url: member.url,
    核对: checkNote(member.author),
  };
}

function buildSecrets(members, killer) {
  const secrets = [];
  const used = new Set();
  if (killer && killer.quote && killer.member) {
    secrets.push(secretFrom(killer.member, killer.quote, killer));
    secrets[0].killer = true;
    used.add(`${killer.member.rid}:${killer.quote}`);
  }
  for (const m of members) {
    if (secrets.length >= 3) break;
    const quote = pickQuote(m.text);
    if (!quote || quote.length < 20 || quote.length > 150 || !m.text.includes(quote)) continue;
    const key = `${m.rid}:${quote}`;
    if (used.has(key)) continue;
    used.add(key);
    secrets.push(secretFrom(m, quote));
  }
  if (secrets.length && !secrets.some((s) => s.killer)) secrets[0].killer = true;
  return secrets;
}

async function pickKillers(title, rows) {
  const blocks = rows.map((row) => {
    const samples = row.members.slice(0, 4).map((m) => `${m.rid}｜${m.text.replace(/\s+/g, " ").slice(0, 280)}`).join("\n");
    return `【${row.d.id} ${row.d.name}】\n${samples}`;
  }).join("\n\n");
  const parsed = await askJson(
    `问题：${title}
下面每一派是几条回答原文。为每一派从原文里挑一句最有力的话，当作这一派的最狠一招。
必须逐字抄原文，不许改字、不许概括、不许拼接两句。招名用 4 个字左右的外号，必须是完整说法，不要截原话开头。例如「上海不唯一」「大妈炒股」。再用 18 字以内说它在讲什么。类型只能是：数据、亲身经历、类比、权威。
只输出 JSON：{"killers":[{"id":"D1","rid":"A01","quote":"逐字原话","title":"招名","point":"在讲什么","type":"数据"}]}

${blocks}`
  );
  const out = new Map();
  for (const row of Array.isArray(parsed.killers) ? parsed.killers : []) {
    const id = String(row.id || "");
    const group = rows.find((r) => r.d.id === id || r.d.name === cleanName(row.name || row.id || ""));
    if (!group || out.has(group.d.id)) continue;
    const member = group.members.find((m) => m.rid === row.rid) || group.members.find((m) => quoteIn(m.text, row.quote));
    if (!member) continue;
    const quote = quoteIn(member.text, row.quote);
    if (!quote) continue;
    out.set(group.d.id, {
      member,
      quote,
      title: row.title,
      point: row.point,
      type: row.type,
    });
  }
  return out;
}

async function judgeHit(title, attack, counter) {
  const aQuote = stripWrap(attack && attack.quote).slice(0, 180);
  const cQuote = stripWrap(counter && counter.quote).slice(0, 180);
  if (aQuote.length < 8 || cQuote.length < 8) throw new Error("缺少原话");
  const parsed = await askJson(
    `你是说书人。只判断我这一招有没有回应对面那一招的要害，不判断谁对谁错。
论题：${title}
对面招名：${String((attack && attack.title) || "").slice(0, 20)}
对面在讲：${String((attack && attack.point) || "").slice(0, 40)}
对面原话：${aQuote}
我方招名：${String((counter && counter.title) || "").slice(0, 20)}
我方在讲：${String((counter && counter.point) || "").slice(0, 40)}
我方原话：${cQuote}
我方原话正面回应了对面那句的要害，hit 为 true。答非所问、只重复本派立场、没碰到对面那句在说的事，hit 为 false。
只输出 JSON：{"hit":false,"reason":"一句人话，40字以内"}`
  );
  let hit = parsed.hit;
  if (hit === "true") hit = true;
  if (hit === "false") hit = false;
  if (typeof hit !== "boolean") throw new Error("没有判断");
  const reason = String(parsed.reason || "").trim().slice(0, 80);
  if (!reason) throw new Error("没有理由");
  return { hit, reason };
}

async function buildRound(title, items) {
  const total = items.length;
  const directions = await defineDirections(title, items);
  if (!directions.length) {
    return { ok: false, message: `回答拉到了 ${total} 条，但没能定出大方向，这一局先不上场。`, total };
  }
  const labels = await classifyAll(title, items, directions);
  const grouped = new Map(directions.map((d) => [d.id, []]));
  let abstainCount = 0;
  for (const it of items) {
    const d = labels.get(it.rid);
    if (!d) abstainCount += 1;
    else grouped.get(d.id).push(it);
  }
  const rows = [];
  const minorVoices = [];
  for (const d of directions) {
    const members = grouped.get(d.id) || [];
    if (!members.length) continue;
    if (members.length / total >= 0.1) rows.push({ d, members });
    else minorVoices.push({ name: d.name, count: members.length });
  }
  rows.sort((a, b) => b.members.length - a.members.length);
  searchBudget = 8;
  const killerMap = new Map();
  await Promise.all([
    (async () => {
      if (!rows.length) return;
      try {
        const picked = await pickKillers(title, rows);
        for (const [id, killer] of picked) killerMap.set(id, killer);
      } catch {
        /* 挑最狠一招失败时，后面用摘要里的原句兜底，仍逐字核对 */
      }
    })(),
    (async () => {
      for (const row of rows) {
        for (const m of row.members.slice(0, 3)) {
          if (searchBudget <= 0) return;
          await ensureAuthor(m);
        }
      }
    })(),
  ]);
  const sects = [];
  for (const row of rows) {
    const secrets = buildSecrets(row.members, killerMap.get(row.d.id)).filter((sec) => {
      const src = row.members.find((m) => m.rid === sec.rid);
      return src && src.text.includes(sec.quote);
    });
    if (!secrets.length) continue;
    const speaker = row.members.find((m) => m.rid === secrets[0].rid) || row.members[0];
    const label = row.d.name;
    sects.push({
      side: row.d.pole || label,
      name: `${label}派`,
      subtitle: row.d.pole === "正" ? "正方" : row.d.pole === "反" ? "反方" : row.d.pole === "看情况" ? "另说" : label.slice(0, 4),
      idea: (row.d.hint || `从「${label}」这个角度看`).slice(0, 30),
      thin: secrets.length < 3,
      members: row.members.map((m) => ({
        rid: m.rid,
        stance: label.slice(0, 20),
        voteup: m.voteup,
      })),
      leader: {
        rid: speaker.rid,
        author: speaker.author || "知乎答主",
        url: speaker.url,
        why: speaker.author
          ? "这一派里接口返回最靠前、且答主和原文对得上的回答"
          : "这一派里接口返回最靠前的回答。答主没对上，先写知乎答主，链接是原文",
      },
      secrets,
      duels: [],
    });
  }
  if (!sects.length) {
    return {
      ok: false,
      message: `回答拉到了 ${total} 条，但没有一派够一成，所以没有上场。`,
      abstainCount,
      minorVoices,
      total,
    };
  }
  const votesReady = sects.every((s) => s.members.every((m) => typeof m.voteup === "number"));
  const shares = sects.map((s) => Math.round((s.members.length * 100) / total));
  let voteShares = sects.map(() => null);
  if (votesReady) {
    const sums = sects.map((s) => s.members.reduce((a, m) => a + m.voteup, 0));
    const all = sums.reduce((a, b) => a + b, 0) || 1;
    voteShares = sums.map((n) => Math.round((n * 100) / all));
  }
  sects.forEach((s, i) => {
    s.answerCount = s.members.length;
    s.voteSum = votesReady ? s.members.reduce((a, m) => a + m.voteup, 0) : 0;
    s.answerShare = shares[i];
    s.voteShare = voteShares[i];
    s.minority = s.answerShare < 10;
  });
  const topShare = sects[0].members.length / total;
  const oneSided = topShare >= 0.8;
  const oneSidedLine = oneSided ? `这题几乎一边倒，这一派占了 ${sects[0].answerShare}%。` : "";
  const minorBits = minorVoices.map((v) => `${v.name} ${v.count} 条`);
  const minorText = [
    minorBits.length ? `少数声音：${minorBits.join("，")}。` : "",
    abstainCount ? `没表态 ${abstainCount} 条。` : "",
  ].join("");
  const keys = sects.map((_, i) => "abcde"[i]);
  const tempers = ["掌门", "侠客", "实干", "神医", "谋士"];
  const temper = {};
  const say = {};
  const attacks = {};
  keys.forEach((k, i) => {
    temper[k] = tempers[i % tempers.length];
    const killer = sects[i].secrets.find((s) => s.killer) || sects[i].secrets[0];
    const head = i === 0 ? `已翻完 ${total} 条回答，第一个门派出山了。` : "这一派上场了。";
    say[k] = `${head}原话里最狠的是这句：<em>${escapeHtml(killer.quote.slice(0, 36))}</em>`;
    attacks[k] = [];
  });
  keys.forEach((k, i) => {
    if (keys.length < 2) return;
    const opp = (i + 1) % keys.length;
    const oppKey = keys[opp];
    const oppKiller = sects[opp].secrets.findIndex((s) => s.killer);
    const from = `${oppKey}.s${oppKiller < 0 ? 0 : oppKiller}`;
    attacks[k] = [{ from, good: {} }];
  });
  const quotePass = sects.reduce((a, s) => a + s.secrets.length + s.duels.length, 0);
  const named = sects.filter((s) => s.leader.author && s.leader.author !== "知乎答主").length;
  const topic = {
    live: true,
    question: title,
    sects,
    loners: [],
    minorityLine: 10,
    oneSided,
    oneSidedLine,
    minorVoices,
    abstainCount,
    minorText,
    stats: {
      "回答总数（本次分析）": total,
      入派回答数: sects.reduce((a, s) => a + s.members.length, 0),
      没表态: abstainCount,
      口径: `这一局只看这一道题，用知乎问题回答接口取了 ${total} 条摘要。先定大方向，再逐条归进去。不到一成的不成派，归在少数声音；没表态的单独计数。一边倒只在一派达到八成时才说。接口顺序和网页默认排序对过，对不上，所以不按赞同重排。引句都在接口摘要里逐字对过。答主对不上的写知乎答主，链接仍是原文。`,
    },
    opening: `各位看官，今日论题：${title}。这一局翻了 ${total} 条回答。${oneSidedLine}我只说书，不下判——谁最强，你说了算。`,
  };
  return {
    ok: true,
    topic,
    preset: { sectKeys: keys, temper, say, attacks },
    quotePass,
    namedLeaders: named,
    abstainCount,
    minorVoices,
    total,
    orderNote: "接口顺序和网页默认排序不一致，未按赞同重排",
  };
}

async function polishTitles(items, quotes) {
  const usable = [];
  for (const q of (quotes || []).slice(0, 12)) {
    const src = items.find((it) => it.rid === q.rid);
    if (!src || !q.quote || !src.text.includes(q.quote)) continue;
    usable.push({ rid: q.rid, quote: q.quote });
  }
  if (!usable.length) return [];
  const text = await askModel(
    `给下面每条原话起一个 4 个字左右的招式外号，必须是完整说法，不要截原话的前几个字。再用 18 字以内说这招在讲什么。类型只能是：数据、亲身经历、类比、权威。不要改原话。\n只输出 JSON：{"titles":[{"rid":"A01","title":"招式名","point":"在讲什么","type":"数据"}]}\n\n${usable.map((q) => `${q.rid}｜${q.quote}`).join("\n")}`
  );
  const parsed = parseJson(text);
  const rows = Array.isArray(parsed.titles) ? parsed.titles : [];
  return rows
    .map((row) => {
      const src = usable.find((u) => u.rid === row.rid);
      if (!src) return null;
      return {
        rid: src.rid,
        quote: src.quote,
        title: moveTitle(row.title, src.quote),
        point: String(row.point || "").slice(0, 22),
        type: row.type,
      };
    })
    .filter(Boolean);
}

function questionUrlFromItems(items) {
  const raw = items && items[0] && items[0].url;
  const m = String(raw || "").match(/zhihu\.com\/question\/(\d+)/);
  return m ? `https://www.zhihu.com/question/${m[1]}` : "";
}

function cacheGet(url) {
  if (!url) return null;
  const hit = splitCache.get(url);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_MS) {
    splitCache.delete(url);
    return null;
  }
  return hit;
}

function cacheSet(url, payload, items) {
  if (!url || !payload || !payload.ok || !items || !items.length) return;
  splitCache.set(url, { at: Date.now(), payload, items });
}

function cachedBody(hit, t0) {
  return {
    ...hit.payload,
    ok: true,
    items: hit.items,
    sig: signItems(hit.items),
    total: hit.items.length,
    cached: true,
    seconds: (Date.now() - t0) / 1000,
  };
}

async function splitCached(questionUrl, title, items) {
  const hit = cacheGet(questionUrl);
  if (hit) return cachedBody(hit, Date.now());
  if (questionUrl && inflight.has(questionUrl)) {
    const built = await inflight.get(questionUrl);
    if (built && built.ok) {
      const again = cacheGet(questionUrl);
      if (again) return cachedBody(again, Date.now());
    }
    if (built && built.ok === false) return built;
  }
  const run = buildRound(title, items)
    .then((built) => {
      if (built && built.ok) cacheSet(questionUrl, built, items);
      return built;
    })
    .finally(() => {
      if (questionUrl) inflight.delete(questionUrl);
    });
  if (questionUrl) inflight.set(questionUrl, run);
  return run;
}

async function preheat(questions) {
  const list = (Array.isArray(questions) ? questions : []).slice(0, 2);
  let warmed = 0;
  let skipped = 0;
  for (const q of list) {
    const questionUrl = cleanQuestionUrl(q && q.url);
    const title = String((q && q.title) || "").trim();
    if (!questionUrl || !title || title.length > 80) continue;
    if (cacheGet(questionUrl) || inflight.has(questionUrl)) {
      skipped += 1;
      continue;
    }
    if (timeLeft() < 25000) break;
    const run = (async () => {
      const items = await fetchAnswers(questionUrl);
      if (!items.length) return { ok: false, message: "这道题没有拉到够长的回答，换一道吧。", total: 0 };
      const built = await buildRound(title, items);
      if (built && built.ok) cacheSet(questionUrl, built, items);
      return built;
    })().finally(() => inflight.delete(questionUrl));
    inflight.set(questionUrl, run);
    try {
      const built = await run;
      if (built && built.ok) warmed += 1;
    } catch (err) {
      if (err && err.retry) break;
    }
  }
  return { ok: true, warmed, skipped };
}

export default async function onRequest(context) {
  const req = context.request;
  const url = new URL(req.url);
  if (req.method === "GET" && url.pathname.startsWith("/api/health")) return json({ ok: true });
  if (req.method !== "POST" || !url.pathname.startsWith("/api/live")) return json({ ok: false, message: "没有这个地址" }, 404);
  const t0 = Date.now();
  try {
    SECRET = (context.env && context.env.ZHIHU_ACCESS_SECRET) || process.env.ZHIHU_ACCESS_SECRET || SECRET;
    const body = await req.json().catch(() => ({}));
    const phase = String(body.phase || "");
    const store = {
      budgetUntil: t0 + 100000,
      drill: phase !== "preheat" && body.drill === "limit",
      low: phase === "preheat",
    };
    return await reqStore.run(store, async () => {
      if (phase === "preheat") {
        const result = await preheat(body.questions);
        result.seconds = (Date.now() - t0) / 1000;
        return json(result);
      }
      const title = String(body.title || "").trim();
      if (!title || title.length > 80) return json({ ok: false, message: "请先选定一道 80 字以内的问题" }, 400);
      if (phase === "fetch") {
        const questionUrl = cleanQuestionUrl(body.questionUrl);
        if (!questionUrl) return json({ ok: false, message: "这道题的链接不对，换一条。" }, 400);
        const hit = cacheGet(questionUrl);
        if (hit) return json(cachedBody(hit, t0));
        if (inflight.has(questionUrl)) {
          try { await inflight.get(questionUrl); } catch { /* 别人那次没分成，下面自己再拉 */ }
          const warmed = cacheGet(questionUrl);
          if (warmed) return json(cachedBody(warmed, t0));
        }
        const items = await fetchAnswers(questionUrl);
        if (!items.length) return json({ ok: false, message: "这道题没有拉到够长的回答，换一道吧。", total: 0 });
        return json({ ok: true, total: items.length, items, sig: signItems(items), questionUrl, seconds: (Date.now() - t0) / 1000 });
      }
      const items = readItems(body.items);
      if (!items || !sigOk(items, body.sig)) return json({ ok: false, message: "这一局的回答对不上，请回到首页重开一局。" }, 400);
      if (phase === "polish") {
        const titles = await polishTitles(items, body.quotes);
        return json({ ok: true, titles, seconds: (Date.now() - t0) / 1000 });
      }
      if (phase === "duel") {
        try {
          const result = await judgeHit(title, body.attack, body.counter);
          return json({ ok: true, judged: true, hit: result.hit, reason: result.reason, seconds: (Date.now() - t0) / 1000 });
        } catch (err) {
          console.error("duel", err && err.message);
          return json({ ok: true, judged: false, hit: null, reason: "这回合没判出来", seconds: (Date.now() - t0) / 1000 });
        }
      }
      if (phase !== "split") return json({ ok: false, message: "没有这一步" }, 400);
      if (store.drill) return json({ ok: false, retry: true, message: "人有点多，刘看山喘口气" });
      const questionUrl = cleanQuestionUrl(body.questionUrl) || questionUrlFromItems(items);
      const built = await splitCached(questionUrl, title, items);
      return json({ ...built, seconds: (Date.now() - t0) / 1000 });
    });
  } catch (err) {
    if ((err && err.home) || badJson(err)) {
      return json({ ok: false, home: true, message: "这道题刘看山没接住，换一题试试" });
    }
    const retry = !!(err && err.retry);
    return json(
      { ok: false, retry, message: retry ? "人有点多，刘看山喘口气" : zhError(err && err.message) },
      retry ? 200 : 500
    );
  }
}
