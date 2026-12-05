import { createHmac, timingSafeEqual } from "node:crypto";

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

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

async function zhihuGet(path, retried) {
  const res = await fetch("https://developer.zhihu.com" + path, {
    headers: headers(),
    signal: AbortSignal.timeout(20000),
  });
  const data = await res.json();
  if (data.Code === 30001 && !retried) {
    await new Promise((r) => setTimeout(r, 6000));
    return zhihuGet(path, true);
  }
  if (data.Code !== 0) {
    const err = new Error(data.Message || "知乎接口没有成功");
    err.code = data.Code;
    throw err;
  }
  return data;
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

function choiceOf(title) {
  const t = String(title || "");
  let yes = "正方";
  let no = "反方";
  if (/考公|考编/.test(t)) {
    yes = "有必要考";
    no = "没必要考";
  } else if (/考研|读研/.test(t)) {
    yes = "值得考研";
    no = "不值得考";
  } else if (/买房/.test(t)) {
    yes = "该买房";
    no = "不该买";
  } else if (/有必要/.test(t)) {
    yes = "有必要";
    no = "没必要";
  } else if (/值得|值不值/.test(t)) {
    yes = "值得";
    no = "不值得";
  } else if (/要不要/.test(t)) {
    yes = "要";
    no = "不要";
  } else if (/该不该/.test(t)) {
    yes = "该";
    no = "不该";
  }
  const binary = /该不该|值不值|有没有必要|有必要|要不要|还值得|值得吗|吗/.test(t);
  const openHint = /如何看待|为什么|怎么办|怎么看|如何评价/.test(t);
  const open = (openHint && !/该不该|值不值|有必要|要不要|还值得|值得吗/.test(t)) || !binary;
  return { open, yes, no };
}

function normBinary(side) {
  const t = String(side || "").replace(/\s/g, "");
  if (!t) return "没表态";
  if (/看情况|分情况|看人|不好说|不能一概|中立|都有道理/.test(t)) return "看情况";
  if (/没表态|跑题|弃权|无关/.test(t)) return "没表态";
  if (/^(反|反对|不该|没必要|不值得|不要)|没有必要|不值得|不该|没必要|不建议|别考|跟风/.test(t)) return "反";
  if (/^(正|赞成|支持|该|有必要|值得|要)|有必要|值得|应该/.test(t)) return "正";
  return "没表态";
}

async function askModel(content) {
  let last = "直答没有返回内容";
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch("https://developer.zhihu.com/v1/chat/completions", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        model: "zhida-fast-1p5",
        stream: false,
        messages: [{ role: "user", content }],
      }),
      signal: AbortSignal.timeout(32000),
    });
    const data = await res.json();
    const msg = data.choices && data.choices[0] && data.choices[0].message;
    const text = (msg && (msg.content || msg.reasoning_content)) || "";
    if (text && !text.startsWith("我叫知乎直答")) return text;
    last = data.Message || data.error?.message || data.message || (text ? "直答没有按要求作答" : "直答没有返回内容");
    if (attempt === 0 && /rate limit/i.test(String(last))) {
      await new Promise((r) => setTimeout(r, 8000));
      continue;
    }
    break;
  }
  throw new Error(last);
}

function parseJson(text) {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("直答没有返回能用的结果");
  const slice = text.slice(start, end + 1);
  try {
    return JSON.parse(slice);
  } catch {
    return JSON.parse(slice.replace(/,\s*([}\]])/g, "$1"));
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

async function labelAll(title, items, open) {
  const lines = items.map((it) => `${it.rid} ${it.text.replace(/\s+/g, " ").slice(0, 70)}`).join("\n");
  const prompt = open
    ? `问题：${title}\n下面每条都是这道题下的回答摘要。给每条一个不超过 8 个字的角度名，表示他站哪边。完全没回答的标「没表态」。\n只输出 JSON：{"labels":[{"rid":"A01","side":"角度名"}]}\n\n${lines}`
    : `问题：${title}\n这是二选一。每条只能标：正、反、看情况、没表态。\n正＝赞成这么做（该、有必要、值得、要）。反＝反对（不该、没必要、不值得、不要、觉得是跟风）。看情况＝明确说要分人分情况。没表态＝玩梗、跑题、完全没回答。明确反对的不要标没表态。\n只输出 JSON：{"labels":[{"rid":"A01","side":"正"}]}\n\n${lines}`;
  let parsed;
  try {
    parsed = parseJson(await askModel(prompt));
  } catch {
    parsed = parseJson(await askModel(prompt + "\n只输出 JSON，不要解释。"));
  }
  return Array.isArray(parsed.labels) ? parsed.labels : [];
}

let searchBudget = 0;

async function ensureAuthor(item) {
  if (item.author || item._tried || searchBudget <= 0) return item;
  item._tried = true;
  const compact = item.text.replace(/\s+/g, "");
  const snips = [];
  if (compact.length >= 12) snips.push(compact.slice(0, 16));
  if (compact.length >= 40) snips.push(compact.slice(22, 40));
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
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  const parts = clean.split(/(?<=[。！？])/).map((s) => s.trim()).filter((s) => s.length >= 20 && s.length <= 150);
  const picked = parts.find((s) => /\d/.test(s)) || parts[0];
  if (picked && clean.includes(picked)) return picked;
  if (clean.length >= 20) return clean.slice(0, 120);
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

function buildSecrets(members) {
  const secrets = [];
  for (const m of members) {
    if (!m.author) continue;
    const quote = pickQuote(m.text);
    if (!quote || quote.length < 20 || quote.length > 150 || !m.text.includes(quote)) continue;
    const type = quoteType(quote);
    secrets.push({
      title: titleOf(type, quote),
      point: quote.replace(/\s+/g, "").slice(0, 18),
      type,
      killer: false,
      quote,
      rid: m.rid,
      author: m.author,
      url: m.url,
      核对: { 引句原文可搜到: true, 答主和链接一致: true, 人工判读: "程序逐字核对通过，未做人工改判" },
    });
    if (secrets.length >= 3) break;
  }
  if (secrets.length) secrets[0].killer = true;
  return secrets;
}

async function buildRound(title, items) {
  const choice = choiceOf(title);
  const labels = await labelAll(title, items, choice.open);
  const byRid = new Map(labels.map((x) => [String(x.rid || ""), x.side]));
  const groups = new Map();
  const counts = {};
  for (const it of items) {
    let side = byRid.get(it.rid);
    side = choice.open ? String(side || "没表态").trim().slice(0, 8) || "没表态" : normBinary(side);
    counts[side] = (counts[side] || 0) + 1;
    if (!groups.has(side)) groups.set(side, []);
    groups.get(side).push(it);
  }
  const total = items.length;
  let rows = [];
  if (choice.open) {
    rows = [...groups.entries()]
      .filter(([side, arr]) => side !== "没表态" && arr.length / total >= 0.1)
      .map(([side, members]) => ({ side, members }))
      .sort((a, b) => b.members.length - a.members.length)
      .slice(0, 5);
  } else {
    for (const side of ["正", "反", "看情况"]) {
      const members = groups.get(side) || [];
      if (members.length / total >= 0.1) rows.push({ side, members });
    }
  }
  searchBudget = 12;
  const enrichOrder = [...rows].sort((a, b) => b.members.length - a.members.length);
  for (const row of enrichOrder) {
    for (const m of row.members.slice(0, 4)) {
      if (searchBudget <= 0) break;
      await ensureAuthor(m);
      if (m.author && pickQuote(m.text)) break;
    }
  }
  const word = (side) => {
    if (choice.open) return side;
    if (side === "正") return choice.yes;
    if (side === "反") return choice.no;
    if (side === "看情况") return "看情况";
    return "没表态";
  };
  const sects = [];
  const voiced = new Set();
  for (const row of rows) {
    const secrets = buildSecrets(row.members);
    if (!secrets.length) continue;
    voiced.add(row.side);
    const speaker = row.members.find((m) => m.rid === secrets[0].rid) || row.members[0];
    const label = word(row.side);
    const name = `${String(label).replace(/派$/, "")}派`.slice(0, 7);
    sects.push({
      side: row.side,
      name,
      subtitle: choice.open ? String(label).slice(0, 4) : row.side === "正" ? "正方" : row.side === "反" ? "反方" : "另说",
      idea: (choice.open ? `从「${label}」这个角度看` : row.side === "看情况" ? "觉得不能一概而论，得看人和处境" : `认为${label}`).slice(0, 30),
      thin: secrets.length < 3,
      members: row.members.map((m) => ({
        rid: m.rid,
        stance: String(label).slice(0, 20),
        voteup: m.voteup,
      })),
      leader: {
        rid: speaker.rid,
        author: speaker.author,
        url: speaker.url,
        why: "这一派里接口返回最靠前、且答主和原文对得上的回答",
      },
      secrets,
      duels: [],
    });
  }
  if (!sects.length) {
    return { ok: false, message: `回答拉到了 ${total} 条，但没有一派能同时对上答主和原文，所以没有上场。`, sideCounts: counts, total };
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
    s.minority = s.answerShare < 20;
  });
  const minorBits = [];
  for (const [side, n] of Object.entries(counts)) {
    if (voiced.has(side)) continue;
    minorBits.push(`${word(side)} ${n} 条`);
  }
  const oneSided = sects.length === 1;
  const minorCount = total - sects[0].members.length;
  const oneSidedLine = oneSided ? `这题几乎一边倒，少数派只有 ${minorCount} 人。` : "";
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
    const good = {};
    sects[i].secrets.forEach((_, j) => {
      good[`${k}.s${j}`] = "这一招是本派答主的原话，正面接上了。我只判接没接住，不判谁对。";
    });
    attacks[k] = [{ from, good }];
  });
  const quotePass = sects.reduce((a, s) => a + s.secrets.length + s.duels.length, 0);
  const topic = {
    live: true,
    question: title,
    sects,
    loners: [],
    minorityLine: 20,
    oneSided,
    oneSidedLine,
    minorText: minorBits.length ? `少数声音：${minorBits.join("，")}。` : "",
    stats: {
      "回答总数（本次分析）": total,
      入派回答数: sects.reduce((a, s) => a + s.members.length, 0),
      口径: `这一局只看这一道题，用知乎问题回答接口取了 ${total} 条摘要。接口顺序和网页默认排序对过，对不上，所以不按赞同重排，也不把这个顺序叫做精选。赞同数接口不给，只有对上了同一条回答才显示。引句都在接口摘要里逐字对过，对不上的没有放上来。`,
    },
    opening: `各位看官，今日论题：${title}。这一局翻了 ${total} 条回答。${oneSidedLine}我只说书，不下判——谁最强，你说了算。`,
  };
  return {
    ok: true,
    topic,
    preset: { sectKeys: keys, temper, say, attacks },
    sideCounts: counts,
    quotePass,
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
    `给下面每条原话起一个 8 字以内的招式名，并用 18 字以内说这招在讲什么。类型只能是：数据、亲身经历、类比、权威。不要改原话。\n只输出 JSON：{"titles":[{"rid":"A01","title":"招式名","point":"在讲什么","type":"数据"}]}\n\n${usable.map((q) => `${q.rid}｜${q.quote}`).join("\n")}`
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
        title: String(row.title || "").slice(0, 12),
        point: String(row.point || "").slice(0, 22),
        type: row.type,
      };
    })
    .filter(Boolean);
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
    const title = String(body.title || "").trim();
    if (!title || title.length > 80) return json({ ok: false, message: "请先选定一道 80 字以内的问题" }, 400);
    if (phase === "fetch") {
      const questionUrl = cleanQuestionUrl(body.questionUrl);
      if (!questionUrl) return json({ ok: false, message: "这道题的链接不对，换一条。" }, 400);
      const items = await fetchAnswers(questionUrl);
      if (!items.length) return json({ ok: false, message: "这道题没有拉到够长的回答，换一道吧。", total: 0 });
      return json({ ok: true, total: items.length, items, sig: signItems(items), seconds: (Date.now() - t0) / 1000 });
    }
    const items = readItems(body.items);
    if (!items || !sigOk(items, body.sig)) return json({ ok: false, message: "这一局的回答对不上，请回到首页重开一局。" }, 400);
    if (phase === "polish") {
      const titles = await polishTitles(items, body.quotes);
      return json({ ok: true, titles, seconds: (Date.now() - t0) / 1000 });
    }
    if (phase !== "split") return json({ ok: false, message: "没有这一步" }, 400);
    const built = await buildRound(title, items);
    built.seconds = (Date.now() - t0) / 1000;
    return json(built, 200);
  } catch (err) {
    return json({ ok: false, message: err.message || "服务出错了" }, 500);
  }
}
