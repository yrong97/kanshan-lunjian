const cache = new Map();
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

async function searchZhihu(query) {
  const url = new URL("https://developer.zhihu.com/api/v1/content/zhihu_search");
  url.searchParams.set("Query", query);
  url.searchParams.set("Count", "10");
  const res = await fetch(url, { headers: headers() });
  const data = await res.json();
  if (data.Code !== 0) {
    const err = new Error(data.Message || "知乎搜索失败");
    err.code = data.Code;
    throw err;
  }
  return (data.Data && data.Data.Items) || [];
}

const PROMPT_BODY = "## 提示词正文（复制区）\n\n你是「看山论剑」的江湖编撰官。下面是一个知乎争议问题下的若干回答，每条都有编号 [Axx]、答主、赞数、链接和正文。\n你的任务：把这些回答按「核心立场」分成 2–5 个门派，为每派整理出最硬的论据（武功秘籍）和对别派的反驳（过招），输出 JSON。\n\n## 第一步：逐条读完，给每条回答定立场\n- 每条回答都要读完全文再判断。长回答的硬论据往往在中后段，不要只看开头。\n- **立场看结尾（v6）**：先找到答主在**结尾**给出的最终结论（最后押谁、最后怎么回答这个问题），把那句话**逐字**摘出来；结尾是参考资料、自我介绍、广告、话题标签的，往前找正文最后的结论句。\n- **中段的对比句不算立场（v6）**：「美国赢实验室，中国赢货架」「X 赢这个、Y 赢那个」这类中段对比、金句常常只是铺垫，答主最后可能照样押一边（例：通篇对比中美，结尾「今天再押中国」→ 中国会赢派，不是各有所长派）。\n- 结尾没押谁、也没回答问题本身的（只讲背景、只讲两国为何都在投入），不入派，放散人并写明「没押谁」。\n- 再给每条回答写一句话立场（15 字内，必须和摘出的结尾结论一致），例如「美国缺电，中国会赢」「两边各有所长」「AI 是泡沫，谁都赢不了」。\n\n## 第二步：分派\n1. 按「对问题的核心判断」分派，不按话题分。同一派的人结论要一致。\n2. 少数派也要成派：只要有 3 条以上认真论证的回答持同一立场（例如「谁都赢不了」「第三方会赢」），就单独成派，不要并进别派。\n3. 门派理念要和每个成员的立场一致；比如「欧洲会赢」和「中美会合作」不是同一个立场，硬放一起时理念要写成能同时概括两者的话（如「中美谁都赢不了」）。\n4. 「散人」只放：纯玩梗、纯情绪、跑题（如只聊美国党争、不谈 AI 竞争）、只有一两句没有任何论据的回答。认真论证过的回答不许放进散人。\n5. **门派名 = 立场本身**，一眼看懂站哪边：格式「立场大白话 + 派」，不超过 7 个字，不许比喻、不许拐弯、不许用地名/山名/典故代替立场。\n   - 正例：中国会赢派、美国会赢派、各有所长派、谁都赢不了派、会涨派、不会涨派、该辞职派。\n   - 反例：硅谷华山（看不出是「美国会赢」）、东风压倒（要先懂典故）、双峰并峙、局外论道。\n   - 武侠味只能放在副标题 subtitle 里（4 字内，如「东风一脉」「硅谷剑宗」），不能替代立场。\n   - 理念 idea 要说人话。\n\n## 第三步：挑武功秘籍（每派 3–5 条）\n挑本派最有说服力的论据。挑之前先问自己：如果对面的人读到这句，会不会觉得「这招有点东西」？\n论据类型必须名副其实，按下面顺序判断，命中第一条就定：\n1. 权威：引句里点名了**说这话的**具体人、机构、媒体或报告（如「国际能源署说」「马斯克说」「《华盛顿时报》写」）。只是提到某个机构的名字、但话是答主自己说的，不算权威。\n2. 数据：引句里有阿拉伯数字或中文数字表示的具体数量、价格、比例、倍数（只有产品型号、年份、「世界第一」「远远甩在身后」这类说法不算数据）。\n3. 亲身经历：引句是答主第一人称讲自己用过、做过、见过的具体事（「我用豆包……」「我们做的工厂项目……」）。光写身份头衔、或者叫读者「你去试试」，不算。\n4. 类比：引句拿历史或别的事物打比方，并借此推出结论。\n不属于以上四类的空口断言（如「美国必须赢」「中国肯定行」）不能当秘籍。\n引句单独拿出来，读者要能看出「它在帮本派说话」：引句本身要含证据或结论，不能只是铺垫（例如只讲秦朝隋朝、没说和中美有什么关系的半句，就要往后多截一点，把结论带上）。\n引句的意思要和本派方向一致：如果原句讲的是中国的事（如字节、DeepSeek），却拿来证明「美国领先」，就是用反了，不许这样用。\n同一派的秘籍尽量来自不同答主，类型尽量不同。\n给每派标出「最狠一招」（killer = true，只标一条）：优先选有具体数字或具体经历、对面最难反驳的那条；类比和空泛判断不当最狠一招。\n每派至少 3 条秘籍；某派实在凑不出 3 条够格的，在该派加字段 \"thin\": true 并照实写，不要拿不够格的凑数。\n\n## 第四步：过招（每派 1–3 条）\n过招 = 本派答主原文里**明确针对别派观点**的反驳。引句里要能看出在驳什么（例如「很多人说……但是……」「你会说……且不说……」）。\n单独一句反问、只表态（「这个问题早已过时」「两派都有道理但都漏了」）而没说出反驳理由的，不算过招——要截到理由那一句。找不到就少写，宁缺毋滥。\n\n## 引句规则（最重要，违反即作废）\n- quote 必须从原回答正文逐字复制，是连续的一段原文（20–150 字），能单独读懂。不要改写、不要合并两处、不要加省略号、不要改标点。\n- rid、author、url 必须和输入里那条回答完全一致；秘籍和过招的 rid 必须是本派成员。\n\n## 输出 JSON 结构（只输出 JSON，不要解释，不要注释）\n{\n  \"question\": \"问题标题\",\n  \"sects\": [\n    {\n      \"name\": \"门派名（立场大白话＋派，≤7字）\", \"subtitle\": \"武侠副标题（4字内，可选）\",\n      \"idea\": \"门派理念（30 字内）\",\n      \"members\": [{\"rid\": \"A01\", \"stance\": \"一句话立场\", \"stance_quote\": \"结尾结论句（逐字摘自原文）\"}],\n      \"leader\": {\"rid\": \"A05\", \"author\": \"答主\", \"url\": \"链接\", \"why\": \"为什么他是掌门（论证最完整/赞最高）\"},\n      \"secrets\": [\n        {\"title\": \"招式名\", \"point\": \"这招在说什么（一句话）\", \"type\": \"数据|亲身经历|类比|权威\",\n         \"killer\": false, \"quote\": \"原文引句\", \"rid\": \"A05\", \"author\": \"答主\", \"url\": \"链接\"}\n      ],\n      \"duels\": [\n        {\"target\": \"被反驳的门派名\", \"move\": \"这招怎么破对方（一句话）\",\n         \"quote\": \"原文引句\", \"rid\": \"A05\", \"author\": \"答主\", \"url\": \"链接\"}\n      ]\n    }\n  ],\n  \"loners\": [{\"rid\": \"A02\", \"reason\": \"玩梗/情绪/跑题/无论据\"}]\n}\n";
function promptBody(){ return PROMPT_BODY; }

function packInput(items) {
  // 直答思考档对过长提示会只回一句自我介绍。实测 4300 字能分门派，7500 字就不干活。
  // 所以每次最多送 5 条，每条只用摘要开头 180 字。核对仍对照接口返回的整段摘要。
  return items
    .slice(0, 5)
    .map((it) => `[${it.rid}] 答主：${it.author}｜赞：${it.voteup}｜链接：${it.url}\n${it.text.slice(0, 180)}`)
    .join("\n\n");
}

async function askZhida(content) {
  let last = "直答没有返回内容";
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch("https://developer.zhihu.com/v1/chat/completions", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        model: "zhida-thinking-1p5",
        stream: false,
        messages: [{ role: "user", content }],
      }),
      signal: AbortSignal.timeout(50000),
    });
    const data = await res.json();
    const msg = data.choices && data.choices[0] && data.choices[0].message;
    const text = (msg && (msg.content || msg.reasoning_content)) || "";
    if (text && !text.startsWith("我叫知乎直答")) return text;
    last = data.Message || data.error?.message || data.message || (text ? "直答没有按要求分门派" : "直答没有返回内容");
    if (attempt < 2 && /rate limit/i.test(String(last))) {
      await new Promise((r) => setTimeout(r, 20000));
      continue;
    }
    break;
  }
  throw new Error(last);
}

function parseJson(text) {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("直答没有返回门派 JSON");
  const slice = text.slice(start, end + 1);
  try {
    return JSON.parse(slice);
  } catch {
    const fixed = slice.replace(/,\s*([}\]])/g, "$1");
    return JSON.parse(fixed);
  }
}

function percents(counts) {
  const total = counts.reduce((a, b) => a + b, 0);
  if (!total) return counts.map(() => 0);
  const raw = counts.map((c) => (c * 100) / total);
  const base = raw.map((x) => Math.floor(x));
  let left = 100 - base.reduce((a, b) => a + b, 0);
  const order = raw
    .map((x, i) => ({ i, f: x - Math.floor(x) }))
    .sort((a, b) => b.f - a.f || a.i - b.i);
  for (let k = 0; k < left; k++) base[order[k].i] += 1;
  return base;
}

function keepQuote(entry, src) {
  if (!entry || !src) return null;
  const quote = String(entry.quote || "");
  const author = String(entry.author || "").trim();
  if (author !== src.author) return null;
  if (quote.length < 20 || quote.length > 150) return null;
  if (!src.text.includes(quote)) return null;
  return quote;
}

function buildPlayable(query, items, drafted) {
  const byId = Object.fromEntries(items.map((it) => [it.rid, it]));
  const dropped = [];
  const sects = [];
  for (const raw of drafted.sects || []) {
    const members = [];
    for (const m of raw.members || []) {
      const src = byId[m.rid];
      if (!src) {
        dropped.push({ rid: m.rid, why: "编号对不上搜索结果" });
        continue;
      }
      members.push({
        rid: src.rid,
        stance: String(m.stance || "").slice(0, 20),
        voteup: src.voteup,
      });
    }
    const memberIds = new Set(members.map((m) => m.rid));
    const secrets = [];
    for (const s of raw.secrets || []) {
      const src = byId[s.rid];
      const quote = keepQuote(s, src);
      if (!quote || !memberIds.has(s.rid)) {
        dropped.push({ rid: s.rid, why: "秘籍引句不在接口原文里，或答主对不上" });
        continue;
      }
      secrets.push({
        title: String(s.title || "这一招").slice(0, 16),
        point: String(s.point || "").slice(0, 40),
        type: ["数据", "亲身经历", "类比", "权威"].includes(s.type) ? s.type : "类比",
        killer: false,
        quote,
        rid: src.rid,
        author: src.author,
        url: src.url,
        核对: { 引句原文可搜到: true, 答主和链接一致: true, 人工判读: "程序逐字核对通过，未做人工改判" },
      });
    }
    const duels = [];
    for (const d of raw.duels || []) {
      const src = byId[d.rid];
      const quote = keepQuote(d, src);
      if (!quote || !memberIds.has(d.rid)) {
        dropped.push({ rid: d.rid, why: "过招引句不在接口原文里，或答主对不上" });
        continue;
      }
      duels.push({
        target: String(d.target || ""),
        move: String(d.move || "反驳").slice(0, 28),
        quote,
        rid: src.rid,
        author: src.author,
        url: src.url,
        核对: { 引句原文可搜到: true, 答主和链接一致: true, 人工判读: "程序逐字核对通过，未做人工改判" },
      });
    }
    if (!members.length || !secrets.length) continue;
    if (!secrets.some((s) => s.killer)) secrets[0].killer = true;
    const leaderSrc =
      members.slice().sort((a, b) => b.voteup - a.voteup)[0];
    const leaderItem = byId[leaderSrc.rid];
    sects.push({
      name: String(raw.name || "未命名派").slice(0, 7),
      subtitle: String(raw.subtitle || "论剑").slice(0, 4),
      idea: String(raw.idea || "").slice(0, 30),
      thin: secrets.length < 3,
      members,
      leader: {
        rid: leaderItem.rid,
        author: leaderItem.author,
        url: leaderItem.url,
        why: "这一局里赞比较高、引句对得上",
      },
      secrets,
      duels,
    });
  }
  if (!sects.length) return { sects, dropped };

  const answerShares = percents(sects.map((s) => s.members.length));
  const voteShares = percents(sects.map((s) => s.members.reduce((a, m) => a + (m.voteup || 0), 0)));
  sects.forEach((s, i) => {
    s.answerCount = s.members.length;
    s.voteSum = s.members.reduce((a, m) => a + (m.voteup || 0), 0);
    s.answerShare = answerShares[i];
    s.voteShare = voteShares[i];
    s.minority = s.answerShare < 20;
  });

  const keys = sects.map((_, i) => "abcde"[i] || `p${i}`);
  const tempers = ["掌门", "侠客", "实干", "神医", "谋士"];
  const temper = {};
  const say = {};
  const attacks = {};
  keys.forEach((k, i) => {
    temper[k] = tempers[i % tempers.length];
    const killer = sects[i].secrets.find((s) => s.killer) || sects[i].secrets[0];
    const bit = killer.quote.slice(0, 36);
    say[k] = `这一派的原话里，最狠的是这句：<em>${escapeHtml(bit)}</em>`;
    const opp = sects.length > 1 ? (i + 1) % sects.length : -1;
    if (opp < 0) {
      attacks[k] = [];
      return;
    }
    const oppKey = keys[opp];
    const oppKiller = sects[opp].secrets.findIndex((s) => s.killer);
    const from = `${oppKey}.s${oppKiller < 0 ? 0 : oppKiller}`;
    const good = {};
    sects[i].secrets.forEach((_, j) => {
      good[`${k}.s${j}`] = "这一招是本派答主的原话，正面接上了。我只判接没接住，不判谁对。";
    });
    attacks[k] = [{ from, good }];
  });

  const memberCount = sects.reduce((a, s) => a + s.members.length, 0);
  const topic = {
    live: true,
    question: query,
    sects,
    loners: drafted.loners || [],
    minorityLine: 20,
    stats: {
      "回答总数（本次分析）": items.length,
      入派回答数: memberCount,
      口径: `这一局是刚刚调知乎搜索接口拉的。接口每次最多 10 条、返回的是摘要不是全文；直答一次吃不下太长，所以这一局只用了前 ${items.length} 条摘要的开头。原来首页上的两道论题仍是赛前整理好的。引句都在接口原文里逐字对过；对不上的 ${dropped.length} 条没有放上页面。`,
    },
    opening: `各位看官，今日论题：${query}。这一局的回答是刚刚用知乎搜索接口拉回来的，一共 ${items.length} 条，不是赛前存好的。我只说书，不下判——谁最强，你说了算。`,
  };
  const preset = { sectKeys: keys, temper, say, attacks };
  return { sects, dropped, topic, preset };
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}

function normalizeItems(raw) {
  return raw
    .map((it) => ({
      author: String(it.AuthorName || "").trim() || "知乎用户",
      voteup: Number(it.VoteUpCount || 0),
      url: String(it.Url || ""),
      title: String(it.Title || ""),
      text: String(it.ContentText || "").trim(),
      type: String(it.ContentType || ""),
    }))
    .filter((it) => it.text.length >= 20 && it.url)
    .map((it, i) => ({ ...it, rid: `A${String(i + 1).padStart(2, "0")}` }));
}

async function liveTopic(query) {
  if (cache.has(query)) return cache.get(query);
  const found = await searchZhihu(query);
  const items = normalizeItems(found);
  if (!items.length) {
    return { ok: false, message: "知乎搜索有返回，但没有够长的回答摘要，这一局先不上页面。", items: [] };
  }
  const used = items.slice(0, 5);
  const extra =
    "补充（这次必须遵守）：下面每条正文只是知乎搜索接口刚刚返回的摘要开头，不是回答全文。quote 和过招引句必须是对应那条正文里连续出现的原句，20 到 150 字，一个字都不能改。正文里没有的句子不要写。人数占比不要你算。只输出合法 JSON。JSON 字符串内部不要用英文双引号，原文里的引号写成「」。\n\n";
  const ask = `${extra}${promptBody()}\n\n用户这次要分的论题是：${query}\n\n下面是接口刚刚拉回的回答：\n\n${packInput(used)}`;
  let drafted;
  let rawText = "";
  try {
    rawText = await askZhida(ask);
    try {
      drafted = parseJson(rawText);
    } catch {
      const repaired = await askZhida(
        "下面这段不是合法 JSON。请只修格式，不要改任何引句原文，不要解释，只输出合法 JSON：\n\n" + rawText.slice(0, 6000)
      );
      drafted = parseJson(repaired);
    }
  } catch (err) {
    return {
      ok: false,
      message: `搜索已经拉回 ${items.length} 条，但分门派这一步没产出合格结果（${err.message}）。不合格的原话没有上页面。`,
      items: items.map(publicItem),
    };
  }
  let built = buildPlayable(query, used, drafted);
  if (!built.topic) {
    try {
      const againText = await askZhida(
        `${ask}\n\n上一次的引句没有逐字出现在正文里，所以作废。请重新只输出 JSON。每个 quote 必须从上面某一条正文里连续复制，20 到 150 字，不要改字，不要改标点。`
      );
      built = buildPlayable(query, used, parseJson(againText));
    } catch {}
  }
  if (!built.topic) {
    return {
      ok: false,
      message: `搜索拉回了 ${items.length} 条，但引句没有一条能在接口原文里逐字对上，所以门派没有上页面。`,
      items: items.map(publicItem),
      dropped: built.dropped.length,
    };
  }
  const out = { ok: true, topic: built.topic, preset: built.preset, items: items.map(publicItem) };
  cache.set(query, out);
  return out;
}

function publicItem(it) {
  return { rid: it.rid, author: it.author, voteup: it.voteup, url: it.url, title: it.title, excerpt: it.text.slice(0, 80) };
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
  if (req.method === "GET" && url.pathname.startsWith("/api/health")) return json({ ok: true });
  if (req.method !== "POST" || !url.pathname.startsWith("/api/live")) {
    return json({ ok: false, message: "没有这个地址" }, 404);
  }
  try {
    SECRET = (context.env && context.env.ZHIHU_ACCESS_SECRET) || process.env.ZHIHU_ACCESS_SECRET || SECRET;
    const body = await req.json().catch(() => ({}));
    const query = String(body.query || "").trim();
    if (!query || query.length > 80) return json({ ok: false, message: "请写一个 80 字以内的论题" }, 400);
    const out = await liveTopic(query);
    return json(out, 200);
  } catch (err) {
    return json({ ok: false, message: err.message || "服务出错了" }, 500);
  }
}
