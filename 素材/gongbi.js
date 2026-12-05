/* 工笔侠客：线描 + 多层晕染（SVG 手绘，自画，无第三方版权）
   用法：gongbi(kind, {mini}) → SVG 字符串；kind = zh / us / both / none */
(function(){
const PAL = {
  zh:  {robe:"#2f6f8c", robeD:"#173e55", lining:"#6fa98a", sash:"#b23a2a", belt:"#8a5a2e", hat:"#c9a46a", boot:"#2a2a28"},
  us:  {robe:"#3c4f66", robeD:"#1d2838", lining:"#9fb3bd", sash:"#24506a", belt:"#5b4a3a", hat:"#c9a46a", boot:"#22262b"},
  both:{robe:"#4f8a6a", robeD:"#24513b", lining:"#d8c79a", sash:"#3f6e4e", belt:"#8a6a2e", hat:"#c9a46a", boot:"#2a2a28"},
  none:{robe:"#a08a62", robeD:"#5e4c30", lining:"#cfc2a0", sash:"#8a6a2e", belt:"#6a5638", hat:"#bfa070", boot:"#3a352c"},
};
let uid = 0;
window.gongbi = function(kind, opt={}){
  const c = PAL[kind] || PAL.zh, id = "gb"+(uid++), mini = !!opt.mini;
  const INK = "#1d2322";
  // 粗细变化的线：用两层（粗淡 + 细浓）模拟起笔收笔
  const L = (d, w=1.6, o=.92) => `<path d="${d}" fill="none" stroke="${INK}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" opacity="${o}"/>`;
  const fold = (d, w=1.1) => `<path d="${d}" fill="none" stroke="${INK}" stroke-width="${w}" stroke-linecap="round" opacity=".62"/>`;
  // 晕染：同一块面叠三层 —— 底色、往衣褶处加深的模糊色、高光提白
  // 分染：沿衣褶用深色宽笔晕开；提白：褶与褶之间用浅色宽笔
  const FOLDS = {};
  const wash = (d, base, deep, gid) => {
    const f = FOLDS[gid] || "";
    return `
    <path d="${d}" fill="url(#${gid})"/>
    <g clip-path="url(#${id}c_${gid})">
      <path d="${d}" fill="none" stroke="${deep}" stroke-width="34" opacity=".55" filter="url(#${id}w)"/>
      <path d="${f}" fill="none" stroke="${deep}" stroke-width="18" opacity=".55" filter="url(#${id}w2)"/>
      <path d="${f}" fill="none" stroke="#f4f0e2" stroke-width="10" opacity=".22" filter="url(#${id}w2)" transform="translate(9 0)"/>
    </g>`;
  };
  const grad = (gid, top, bot) => `<linearGradient id="${gid}" x1="0" y1="0" x2=".3" y2="1"><stop offset="0" stop-color="${top}" stop-opacity=".92"/><stop offset=".55" stop-color="${top}"/><stop offset="1" stop-color="${bot}"/></linearGradient>`;
  const clip = (gid, d) => `<clipPath id="${id}c_${gid}"><path d="${d}"/></clipPath>`;

  const RF = "M176 240 C170 320 156 420 132 520 C124 556 112 590 100 612 M246 240 C254 330 270 430 298 520 C308 556 322 586 340 600 M160 360 C150 420 132 480 110 560 M262 360 C276 430 294 500 318 572 M186 420 C182 480 176 540 168 600 M232 430 C236 490 242 552 250 612 M150 330 C146 380 140 430 126 480 M272 330 C280 380 288 430 300 470 M140 520 C136 560 128 590 120 610 M286 530 C292 566 302 590 314 608";
  FOLDS[`${id}g1`] = RF;
  FOLDS[`${id}g2`] = "M262 214 C278 200 292 182 302 164 M276 222 C290 206 302 188 310 172 M252 230 C270 216 286 198 296 180 M246 256 C262 272 280 290 300 302 M256 240 C270 262 288 282 306 296";
  FOLDS[`${id}g3`] = "M150 232 C128 254 114 284 106 320 M142 250 C126 276 118 304 114 336 M156 248 C142 274 132 304 126 340 M132 236 C116 258 104 284 98 312 M164 262 C176 270 200 280 230 282";
  /* ---------- 共用的身体（3/4 侧身，迈步） ---------- */
  const ROBE = "M168 196 C150 204 140 226 138 252 C134 300 128 352 118 404 C104 474 86 540 64 610 C104 622 150 616 186 624 C214 630 252 626 296 616 C322 610 344 606 362 598 C334 540 306 470 290 404 C280 356 276 300 270 252 C266 222 252 204 232 196 Z";
  const LINING = "M200 206 C196 260 192 330 188 404 C184 480 178 552 170 622 C190 626 206 627 222 626 C218 552 214 470 212 404 C210 330 208 262 214 206 Z";
  const UNDER = "M150 600 C170 640 200 650 224 646 C250 652 290 640 330 606 C300 618 260 628 224 626 C190 628 160 620 150 600Z";
  const SLEEVE_L = "M162 208 C130 222 108 256 96 296 C88 326 92 350 106 362 C122 354 132 338 140 320 C146 300 152 276 160 258 Z";
  const SLEEVE_R = "M238 206 C262 214 284 232 300 256 C312 274 318 296 316 312 C304 318 288 312 276 300 C264 286 254 268 246 250 Z";
  const HEAD = "M184 150 C182 132 192 118 206 118 C222 118 232 132 230 150 C230 168 222 186 208 190 C194 190 186 172 184 150Z";
  const NECK = "M194 184 C196 196 196 202 192 210 L224 210 C220 202 220 194 222 184 Z";
  const HAT = "M120 128 C150 98 182 84 208 82 C238 84 270 98 296 128 C270 140 236 144 208 144 C180 144 148 140 120 128Z";
  const HATTOP = "M186 96 C190 78 198 68 208 66 C220 68 228 80 230 96 C222 100 194 100 186 96Z";
  const BELT = "M140 300 C170 312 240 314 274 300 L276 322 C240 336 172 334 138 322 Z";
  const SASH = "M150 312 C112 330 72 372 30 380 C70 396 108 372 140 346 C118 392 92 430 60 452 C108 444 142 398 164 332 Z";
  const SASH_R = "M262 316 C292 336 318 372 352 380 C330 394 300 380 276 348 Z";
  const BOOT_L = "M86 600 C80 616 72 628 60 636 C82 642 112 640 126 632 C126 620 124 610 120 602Z";
  const BOOT_R = "M300 604 C306 620 318 632 338 638 C318 646 290 644 276 636 C276 624 278 612 282 604Z";
  const HAND = (x,y,r=11) => `<ellipse cx="${x}" cy="${y}" rx="${r}" ry="${r*.82}" fill="#efd9bc" stroke="${INK}" stroke-width="1.3"/>`;

  /* ---------- 兵器 ---------- */
  const sword = (x1,y1,x2,y2,gl) => {
    const dx=x2-x1, dy=y2-y1, n=Math.hypot(dx,dy), ux=dx/n, uy=dy/n, px=-uy, py=ux;
    const g1=[x1+ux*26, y1+uy*26];
    return `<g>
      <line x1="${x1}" y1="${y1}" x2="${g1[0]}" y2="${g1[1]}" stroke="#4a2e1c" stroke-width="7" stroke-linecap="round"/>
      <line x1="${g1[0]-px*13}" y1="${g1[1]-py*13}" x2="${g1[0]+px*13}" y2="${g1[1]+py*13}" stroke="#8a6a3a" stroke-width="5" stroke-linecap="round"/>
      <path d="M${g1[0]-px*3.2} ${g1[1]-py*3.2} L${x2} ${y2} L${g1[0]+px*3.2} ${g1[1]+py*3.2}Z" fill="url(#${id}blade)" stroke="${INK}" stroke-width="1"/>
      <line x1="${g1[0]}" y1="${g1[1]}" x2="${x2-ux*10}" y2="${y2-uy*10}" stroke="${INK}" stroke-width=".6" opacity=".6"/>
      <path d="M${x1} ${y1} q${-px*10+ux*-8} ${-py*10+uy*-8} ${-px*4+ux*-26} ${-py*4+uy*-26}" stroke="${c.sash}" stroke-width="2" fill="none"/>
      ${gl?`<line class="glint" x1="${g1[0]+ux*40}" y1="${g1[1]+uy*40}" x2="${x2}" y2="${y2}" stroke="#fff" stroke-width="2.4" stroke-linecap="round" style="filter:drop-shadow(0 0 5px #fff)"/>`:""}
    </g>`;
  };

  /* ---------- 各派手臂、道具 ---------- */
  let backLayer = "", armL = "", armR = "", props = "", hatOn = true, extraHead = "";
  if (kind === "zh") {        // 举剑指天 + 左手剑指
    armR = wash("M236 210 C262 200 286 176 300 146 C306 132 318 128 326 136 C330 146 322 162 312 180 C298 206 280 230 258 246 Z", c.robe, c.robeD, `${id}g2`)
         + L("M236 210 C262 200 286 176 300 146 C306 132 318 128 326 136 C330 146 322 162 312 180 C298 206 280 230 258 246", 1.8)
         + fold("M262 214 C278 200 292 182 302 164 M276 222 C290 206 302 188 310 172");
    props = sword(318, 132, 392, -10, true) + HAND(318,134,12);
    armL = wash(SLEEVE_L, c.robe, c.robeD, `${id}g3`) + L(SLEEVE_L, 1.8)
         + fold("M150 232 C128 254 114 284 106 320 M142 250 C126 276 118 304 114 336")
         + `<path d="M100 352 C92 366 84 376 74 380 C70 372 72 362 78 356 C86 352 94 350 100 352Z" fill="#efd9bc" stroke="${INK}" stroke-width="1.3"/><path d="M76 368 L56 360 M78 374 L58 372" stroke="${INK}" stroke-width="3" stroke-linecap="round"/><path d="M76 368 L56 360 M78 374 L58 372" stroke="#efd9bc" stroke-width="1.6" stroke-linecap="round"/>`;
    backLayer = `<path class="sway" d="${SASH}" fill="url(#${id}gs)" opacity=".95"/>${L(SASH,1.3,.8)}`;
  }
  if (kind === "us") {        // 抱臂，剑负于背，披风
    backLayer = sword(110, 120, 300, 470, false)
      + `<path class="sway" d="M168 200 C120 260 96 400 70 600 C130 560 160 420 190 230Z" fill="${c.sash}" opacity=".85"/>`;
    armL = wash("M150 236 C170 270 230 284 266 262 C276 276 268 296 238 302 C196 308 160 294 146 270Z", c.robe, c.robeD, `${id}g3`)
         + L("M150 236 C170 270 230 284 266 262 C276 276 268 296 238 302 C196 308 160 294 146 270Z", 1.8) + HAND(256,270) + HAND(164,280);
    armR = "";
  }
  if (kind === "both") {      // 双手各一剑
    armL = wash(SLEEVE_L, c.robe, c.robeD, `${id}g3`) + L(SLEEVE_L,1.8);
    armR = wash(SLEEVE_R, c.robe, c.robeD, `${id}g2`) + L(SLEEVE_R,1.8);
    props = sword(104, 360, 20, 600, false) + HAND(104,358) + sword(310, 312, 390, 560, true) + HAND(310,312);
    backLayer = `<path class="sway" d="${SASH}" fill="url(#${id}gs)" opacity=".9"/>`;
  }
  if (kind === "none") {      // 隐士持钓竿
    armL = wash(SLEEVE_L, c.robe, c.robeD, `${id}g3`) + L(SLEEVE_L,1.8);
    armR = wash(SLEEVE_R, c.robe, c.robeD, `${id}g2`) + L(SLEEVE_R,1.8);
    props = `<path d="M312 306 Q250 80 20 20" stroke="#6b5232" stroke-width="3.2" fill="none"/><path class="sway" d="M20 20 L24 300" stroke="${INK}" stroke-width=".8" fill="none" opacity=".6"/>` + HAND(312,308) + HAND(104,358);
  }

  const defs = `<defs>
    ${grad(`${id}g1`, c.robe, c.robeD)}${grad(`${id}g2`, c.robe, c.robeD)}${grad(`${id}g3`, c.robe, c.robeD)}
    ${grad(`${id}gl`, c.lining, "#f2ecd8")}${grad(`${id}gs`, c.sash, "#7a1f16")}${grad(`${id}gh`, "#e2c690", c.hat)}
    <linearGradient id="${id}blade" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#9aa6a8"/><stop offset=".5" stop-color="#f4f6f2"/><stop offset="1" stop-color="#7d898c"/></linearGradient>
    <radialGradient id="${id}skin" cx=".45" cy=".4" r=".7"><stop offset="0" stop-color="#f6e6cf"/><stop offset="1" stop-color="#dcb892"/></radialGradient>
    ${clip(`${id}g1`, ROBE)}${clip(`${id}g2`, kind==="zh"?"M236 210 C262 200 286 176 300 146 C306 132 318 128 326 136 C330 146 322 162 312 180 C298 206 280 230 258 246 Z":SLEEVE_R)}
    ${clip(`${id}g3`, kind==="us"?"M150 236 C170 270 230 284 266 262 C276 276 268 296 238 302 C196 308 160 294 146 270Z":SLEEVE_L)}
    <filter id="${id}w" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="9"/></filter><filter id="${id}w2" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="5"/></filter>
    <filter id="${id}b" x="-5%" y="-5%" width="110%" height="110%"><feTurbulence baseFrequency=".9" numOctaves="1" seed="3"/><feDisplacementMap in="SourceGraphic" scale=".7"/></filter>
    <filter id="${id}silk" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".8 .05" numOctaves="2" seed="7" result="n"/><feColorMatrix in="n" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 .18 0" result="m"/><feComposite in="m" in2="SourceGraphic" operator="in" result="t"/><feMerge><feMergeNode in="SourceGraphic"/><feMergeNode in="t"/></feMerge></filter>
  </defs>`;

  /* 衣褶：长线条 + 短碎褶，粗细两层 */
  const robeFolds = fold("M176 240 C170 320 156 420 132 520 C124 556 112 590 100 612", 1.3)
    + fold("M246 240 C254 330 270 430 298 520 C308 556 322 586 340 600", 1.3)
    + fold("M160 360 C150 420 132 480 110 560 M262 360 C276 430 294 500 318 572", 1)
    + fold("M186 420 C182 480 176 540 168 600 M232 430 C236 490 242 552 250 612", .9)
    + fold("M120 470 C128 478 136 482 146 482 M290 480 C300 486 310 488 322 486", .9)
    + fold("M100 560 C110 566 122 568 134 566 M312 560 C322 568 336 572 350 570", .9)
    + fold("M150 330 C146 380 140 430 126 480 M272 330 C280 380 288 430 300 470", .8)
    + fold("M140 520 C136 560 128 590 120 610 M286 530 C292 566 302 590 314 608", .8)
    + fold("M126 480 c6 4 12 6 20 5 M300 470 c-6 5 -12 7 -20 6 M168 600 c8 -6 18 -8 28 -6", .8);
  const lapel = L("M192 208 C200 236 206 262 210 300", 1.6) + L("M226 208 C220 236 214 262 210 300", 1.6);
  const face = `<path d="${HEAD}" fill="url(#${id}skin)" stroke="${INK}" stroke-width="1.3"/>
    <path d="M186 142 C196 150 220 150 230 142 L230 156 C218 160 198 160 186 156Z" fill="#6a4a30" opacity=".28" filter="url(#${id}w2)"/>
    <path d="M197 153 q6 -2.5 12 0 M216 152 q5 -2 10 .5" stroke="${INK}" stroke-width="1.9" fill="none" stroke-linecap="round"/>
    <path d="M200 160 q4 -2.2 8 0 M218 159.5 q3.5 -2 7 0" stroke="${INK}" stroke-width="1.5" fill="none" stroke-linecap="round"/>
    <circle cx="204" cy="160" r="1.1" fill="${INK}"/><circle cx="221.5" cy="159.6" r="1.1" fill="${INK}"/>
    <path d="M213 162 q-2.5 9 .5 12 q2 1 4 -.5" stroke="${INK}" stroke-width=".9" fill="none"/>
    <path d="M207 180 q5 1.6 10 0" stroke="#8a3a2c" stroke-width="1.1" fill="none" stroke-linecap="round"/>
    <path d="M203 177 q-2 8 2 14 M222 176 q2 8 -1 14" stroke="${INK}" stroke-width=".5" opacity=".45" fill="none"/>
    <path d="M188 150 C186 136 194 126 204 124" stroke="${INK}" stroke-width="2.6" fill="none" opacity=".75"/>`;
  const hat = hatOn ? `<g>
    <path d="M120 128 C150 98 182 84 208 82 C238 84 270 98 296 128 C270 140 236 144 208 144 C180 144 148 140 120 128Z" fill="url(#${id}gh)" stroke="${INK}" stroke-width="1.6"/>
    ${[...Array(9)].map((_,i)=>`<path d="M208 84 L${130+i*20} ${128+Math.abs(i-4)*1.5}" stroke="#7a5a30" stroke-width=".7" opacity=".7"/>`).join("")}
    <path d="M134 120 C170 128 246 128 282 120 M150 108 C180 114 236 114 266 108" stroke="#7a5a30" stroke-width=".7" fill="none" opacity=".6"/>
    <path d="M124 132 C170 150 248 150 292 132 C248 156 168 156 124 132Z" fill="${INK}" opacity=".18"/>
    <path d="${HATTOP}" fill="#d8b77a" stroke="${INK}" stroke-width="1.3"/>
    <path class="sway" d="M150 136 C146 170 150 196 140 220" stroke="${c.sash}" stroke-width="1.6" fill="none"/></g>` : "";
  const ground = `<ellipse cx="206" cy="636" rx="170" ry="12" fill="rgba(30,60,50,.16)" filter="url(#${id}w)"/>`;

  const body = `
    ${wash(ROBE, c.robe, c.robeD, `${id}g1`)}
    <path d="${LINING}" fill="url(#${id}gl)" opacity=".95"/>
    <path d="${UNDER}" fill="${c.lining}" opacity=".7"/>
    ${L(ROBE, 2.2)}${L(LINING, 1.2, .7)}
    ${robeFolds}
    <path d="${BOOT_L}" fill="${c.boot}" stroke="${INK}" stroke-width="1.2"/><path d="${BOOT_R}" fill="${c.boot}" stroke="${INK}" stroke-width="1.2"/>
    <path d="${BELT}" fill="${c.belt}" stroke="${INK}" stroke-width="1.4"/>
    <path d="M150 312 C180 320 236 322 266 312" stroke="#e8c98a" stroke-width="1" fill="none" opacity=".8"/>
    <rect x="198" y="304" width="20" height="22" rx="3" fill="#c9a24a" stroke="${INK}" stroke-width="1"/>
    <path class="sway" d="${SASH_R}" fill="url(#${id}gs)" opacity=".92"/>
    <path d="${NECK}" fill="url(#${id}skin)" stroke="${INK}" stroke-width="1.2"/>
    ${lapel}`;

  return `<svg class="fig gb" viewBox="0 -20 410 680" xmlns="http://www.w3.org/2000/svg">${defs}${mini?"":ground}
    <g filter="url(#${id}silk)">${backLayer}${body}${armL}${face}${hat}${armR}${props}</g></svg>`;
};
})();
