# 看山论剑 · 知乎 AI 黑客松

一个问题，几大门派，谁最强你说了算。

看山论剑把一道知乎争议问题下的回答，按立场分成几大门派；每一派的论据都保留答主原话和原回答链接，用户可以当裁判、出战接招、改投，最后生成一张可复制的论点卡。

## 线上地址

https://kanshan.782641935.xyz

> 域名备案/解析按腾讯云 EdgeOne Makers 配置；如打不开，见文末「部署」。

## 功能

- **两派到五派**：AI 把回答按立场分组，标出回答占比、点赞占比、少数派。
- **论据可回源**：每条论据标注数据/亲身经历/类比/权威，附答主原话和知乎原回答链接。
- **现场出题**：首页有知乎热榜，点一条就开打。自己输入时先选出一道相关问题，再拉这道题下的回答摘要分派。开打前可以先表态、押哪派人最多。第一派出来就上场。引句必须和接口原文逐字对上，对不上不上面。
- **出战与改投**：刘看山替对面出一招，用户用本派论据接；接住后可坚持或改投，再打一轮。
- **论点卡**：一键复制「我站哪派、凭哪几招、对面最狠一招怎么接、改没改过立场」。

## 技术

- 前端：原生 HTML/CSS/JS，无构建步骤，字体和古画素材在 `fonts/`、`素材/`。
- 后端：EdgeOne Makers Cloud Function，入口 `cloud-functions/api/live.js`，路由 `POST /api/live`。
- 知乎开放能力：搜索接口取回答摘要；直答 `zhida-thinking-1p5` 按提示词分门派。
- 引句核对：`keepQuote` 在接口返回原文里逐字匹配，答主、链接、长度都要对上，否则丢弃。

## 本地运行

需要 Node.js 18+ 和 EdgeOne CLI：

```bash
npm i -g edgeone
edgeone makers dev
```

环境变量：

```bash
export ZHIHU_ACCESS_SECRET=你的知乎开放平台密钥
```

密钥只放在服务端环境变量，不能写进前端代码或提交到仓库。

## 部署

```bash
edgeone makers deploy . --name zhihu-hackathon-1205 --area overseas --skip-ai-gateway-sync
```

`edgeone.json` 里把 Cloud Functions 的最大执行时长设为 120 秒（现场出题一次约 60–95 秒）。

## 数据与版权

- 演示用的两道预置题（中美 AI、AI 伴侣）来自知乎公开回答，保留答主和原回答链接。
- 预置题三：人工智能是会导致大量失业，还是会创造更多就业机会？（`data_AI失业.js`，知乎公开回答，保留答主和原回答链接）。
- 刘看山形象版权归知乎所有，仅用于本次知乎黑客松参赛作品。
- 古画素材来自公开资源，字体授权见 `fonts/OFL_*.txt`。
- 印章 logo 使用「崇羲篆体」（王心怡、季旭昇，CC BY-ND 3.0 TW），仅用于本项目标识。

## 目录

```
index.html              页面与交互
data.js / data_AI伴侣.js 两道预置题
cloud-functions/api/live.js 现场分派
cloud-functions/api/hot.js 热榜
cloud-functions/api/questions.js 相关问题
fonts/ 素材/            字体与古画素材
edgeone.json            Cloud Functions 配置
```
