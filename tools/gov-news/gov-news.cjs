// tools/gov-news/gov-news.cjs … 省庁の公表情報の「今週のまとめ」（/news/）を毎週1本作る（2026-12-12）
//
// ハチワレさん「各ドメインでニュースを毎週、配信するをやりたいね」→ 財政課転職＝総務省（自治体・地方財政）、
// saiyo-media・offerboxapp.com＝厚生労働省（採用・労働の制度）。jobs・skill の統計レポート（tools/stats-news）とは別物。
//
//   node tools/gov-news/gov-news.cjs                    … 前の週（月〜日）の発表を集めて _gov-news/<月曜の日付>.json に保存し、news/ を作り直す
//                                                         （config の period が "month" なら前の月を _gov-news/<YYYY-MM>.json に。毎週回してよい）
//   node tools/gov-news/gov-news.cjs --date 2026-12-14  … その日に回したことにする
//   node tools/gov-news/gov-news.cjs --dry              … 書き込まずに、拾う発表だけ表示
//   node tools/gov-news/gov-news.cjs --build-only       … 取りに行かず、保存済みの週から news/ だけ作り直す
//
// 設定は同じフォルダの config.json（サイト名・元の省庁・拾う条件・分類・外枠を借りるページ）。
// ⚠ 載せるのは公表日・見出し（原文のまま）・リンク・担当部局だけ。本文の要約・解説・推測は書かない（自動で公開されるため）。
//   分類ごとの説明文は config.json に人が書いた固定の文。
// ⚠ 外枠（ヘッダー・フッター・CSS）は config.shellFrom のページから借りる。サイト側の生成器には手を入れない
//   （offerboxapp.com・saiyo-media は別の端末が生成器を使っているため）。
// ⚠ このファイルは zaiseika-tenshoku・scoutdaikou_offerbox・saiyo-media に同じものがある（鏡写し）。違いは config.json だけ。
const fs = require('fs'), path = require('path');

const HERE = __dirname, ROOT = path.join(HERE, '..', '..');
const cfg = JSON.parse(fs.readFileSync(path.join(HERE, 'config.json'), 'utf8'));
const DATA = path.join(ROOT, '_gov-news'), OUT = path.join(ROOT, cfg.outDir || 'news');
const BASE = '/' + (cfg.outDir || 'news') + '/';
const UA = 'Mozilla/5.0 (compatible; gov-news-digest/1.0)';

const args = process.argv.slice(2);
const opt = k => { const i = args.indexOf(k); return i < 0 ? null : (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true); };
const DRY = !!opt('--dry');
const realToday = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const today = typeof opt('--date') === 'string' ? opt('--date') : realToday;   /* 週の区切り（この日の前の月〜日を集める） */
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const z2h = s => String(s).replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const strip = s => s.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const jd = d => `${d.slice(0, 4)}年${Number(d.slice(5, 7))}月${Number(d.slice(8, 10))}日`;
const md = d => `${Number(d.slice(5, 7))}月${Number(d.slice(8, 10))}日`;

async function get(url, enc = 'utf-8'){
  const res = await fetch(url, { headers: { 'User-Agent': UA } });
  if(!res.ok){ const e = new Error(`${res.status} ${url}`); e.status = res.status; throw e; }
  return new TextDecoder(enc).decode(await res.arrayBuffer());
}

/* ---------- 元の発表 ---------- */
/* 厚生労働省「報道発表資料」の月別一覧（/stf/houdou/houdou_list_YYYYMM.html）。日付の見出し＋ul.m-listNews */
async function mhlw(from, to){
  const months = [...new Set([from.slice(0, 7), to.slice(0, 7)])];
  const out = [];
  for(const m of months){
    const html = await get(`https://www.mhlw.go.jp/stf/houdou/houdou_list_${m.replace('-', '')}.html`);
    const parts = html.split(/<h3 class="m-hdgLv3__hdg">/).slice(1);
    for(const p of parts){
      const d = z2h(p).match(/^(\d{4})年(\d+)月(\d+)日/); if(!d) continue;
      const date = `${d[1]}-${d[2].padStart(2, '0')}-${d[3].padStart(2, '0')}`;
      const list = p.split(/<div class="m-hdgLv3">/)[0];
      for(const a of list.matchAll(/<a href="([^"]+)"[^>]*>\s*<div class="m-listNews__txt"><span>([\s\S]*?)<\/span>/g))
        out.push({ date, title: strip(a[2]), url: new URL(a[1], 'https://www.mhlw.go.jp').href, org: '厚生労働省', dept: '' });
    }
  }
  return out;
}
/* 総務省「報道資料」の月別一覧（今月＝/menu_news/s-news/index.html、過去の月＝YYMMm.html）。表は 発表日｜内容｜担当局 */
async function soumu(from, to){
  const thisMonth = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 7);
  const months = [...new Set([from.slice(0, 7), to.slice(0, 7)])];
  const out = [];
  for(const m of months){
    const url = m === thisMonth ? 'https://www.soumu.go.jp/menu_news/s-news/index.html' : `https://www.soumu.go.jp/menu_news/s-news/${m.slice(2, 4)}${m.slice(5, 7)}m.html`;
    let html; try { html = await get(url, 'shift_jis'); } catch(e){ if(e.status === 404) continue; throw e; }
    for(const r of html.matchAll(/<tr>\s*<td[^>]*class="nw"[^>]*>([^<]+)<\/td>\s*<td><a href="([^"]+)">([\s\S]*?)<\/a><\/td>\s*<td[^>]*>([\s\S]*?)<\/td>/g)){
      const d = z2h(r[1]).match(/(\d{4})年(\d+)月(\d+)日/); if(!d) continue;
      out.push({ date: `${d[1]}-${d[2].padStart(2, '0')}-${d[3].padStart(2, '0')}`, title: strip(r[3]), url: new URL(r[2], 'https://www.soumu.go.jp' + (url.match(/\/menu_news\/s-news\//) ? '/menu_news/s-news/' : '/')).href, org: '総務省', dept: strip(r[4]) });
    }
  }
  return out;
}
/* 厚生労働省「新着情報」RSS（直近2週間ほど・UTF-8）。報道発表に載らない審議会の資料・公表事案・調査も入る */
async function mhlwRss(from, to){
  const x = await get('https://www.mhlw.go.jp/stf/news.rdf');
  return [...x.matchAll(/<item[^>]*>([\s\S]*?)<\/item>/g)].map(m => {
    const g = re => (m[1].match(re) || [])[1] || '';
    return { date: g(/<dc:date>([^<]+)/).slice(0, 10), title: strip(g(/<title>([\s\S]*?)<\/title>/).replace(/<!\[CDATA\[|\]\]>/g, '')), url: g(/<link>([^<]+)/).trim(), org: '厚生労働省', dept: '' };
  }).filter(it => it.date && it.url);
}
const SOURCES = { mhlw, mhlwRss, soumu };
const SOURCE_NAME = { mhlw: '厚生労働省「報道発表資料」', mhlwRss: '厚生労働省「新着情報」', soumu: '総務省「報道資料」' };

/* ---------- 選ぶ・分ける ---------- */
/* 分類は ①担当局（config の dept）→ ②見出しの語（re・上から順）→ ③最後の分類 */
const re = s => s ? new RegExp(s) : null;
function pick(items){
  const inc = re(cfg.include), exc = re(cfg.exclude), deptInc = cfg.includeDept ? new Set(cfg.includeDept) : null;
  return items.filter(it => {
    if(exc && exc.test(it.title)) return false;
    if(deptInc && deptInc.has(it.dept)) return true;
    return inc ? inc.test(it.title) : true;
  }).map(it => ({ ...it, cat: (cfg.categories.find(c => c.dept && c.dept.includes(it.dept)) || cfg.categories.find(c => c.re && new RegExp(c.re).test(it.title)) || cfg.categories[cfg.categories.length - 1]).key }));
}

/* ---------- 外枠 ---------- */
function shell(){
  const ref = path.join(ROOT, cfg.shellFrom);
  let html = fs.readFileSync(ref, 'utf8');
  const refUrl = cfg.site + '/' + cfg.shellFrom.replace(/index\.html$/, '');
  /* 相対パスを絶対パスに（借りたページと階層が違うため） */
  const abs = h => h.replace(/\b(href|src)="(?!https?:|\/|#|mailto:|tel:|data:|javascript:)([^"]*)"/g, (m, a, v) => `${a}="${new URL(v, refUrl).pathname}${new URL(v, refUrl).search}${new URL(v, refUrl).hash}"`);
  const hEnd = html.indexOf('</header>'), fStart = html.search(/<footer[\s>]/);
  if(hEnd < 0 || fStart < 0) throw new Error(`${cfg.shellFrom} にヘッダーかフッターが見つからない`);
  const head = abs(html.slice(0, hEnd + '</header>'.length)), foot = abs(html.slice(fStart));
  return ({ title, desc, canon, main }) => head
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(title)}｜${esc(cfg.siteName)}</title>`)
    .replace(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${esc(desc)}">`)
    .replace(/<link rel="canonical" href="[^"]*">/, `<link rel="canonical" href="${esc(cfg.site + canon)}">`)
    .replace(/<meta property="og:title" content="[^"]*">/, `<meta property="og:title" content="${esc(title)}">`)
    .replace(/<meta property="og:description" content="[^"]*">/, `<meta property="og:description" content="${esc(desc)}">`)
    .replace(/<meta property="og:url" content="[^"]*">/, `<meta property="og:url" content="${esc(cfg.site + canon)}">`)
    .replace(/<meta property="og:type" content="[^"]*">/, '<meta property="og:type" content="article">')
    + `\n${CSS}\n<main class="gn">${main}</main>\n` + foot;
}
const CSS = `<style>
.gn{max-width:860px;margin:0 auto;padding:24px 16px 48px;line-height:1.85}
.gn h1{font-size:1.45rem;line-height:1.5;margin:.2em 0 .5em}.gn .gn-meta{font-size:.85rem;opacity:.75;margin:0}
.gn h2{font-size:1.12rem;margin:2em 0 .5em;padding-left:.6em;border-left:4px solid currentColor}
.gn .gn-note{font-size:.9rem;opacity:.85}.gn ul.gn-items{list-style:none;padding:0;margin:.4em 0}
.gn ul.gn-items li{padding:10px 0;border-bottom:1px solid rgba(0,0,0,.1)}.gn ul.gn-items small{display:block;opacity:.7;font-size:.82rem}
.gn .gn-box{background:rgba(0,0,0,.04);border-radius:8px;padding:12px 16px;font-size:.9rem;margin:1.5em 0}
.gn .gn-cta{border:1px solid rgba(0,0,0,.15);border-radius:12px;padding:18px;margin:2em 0}.gn .gn-cta a.gn-btn{display:inline-block;margin-top:.5em;padding:10px 18px;border-radius:999px;background:var(--accent,#1E3A8A);color:#fff;text-decoration:none;font-weight:700}
.gn table{width:100%;border-collapse:collapse;font-size:.9rem}.gn td,.gn th{text-align:left;padding:6px 8px;border-bottom:1px solid rgba(0,0,0,.1)}
</style>`;

/* ---------- ページ ---------- */
function build(){
  const weeks = fs.existsSync(DATA) ? fs.readdirSync(DATA).filter(f => /^\d{4}-\d\d(-\d\d)?\.json$/.test(f)).sort().reverse().map(f => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8'))).filter(w => w.items.length) : [];
  if(DRY) return;
  fs.rmSync(OUT, { recursive: true, force: true });
  if(!weeks.length) return;
  const page = shell();
  const write = (rel, html) => { const d = path.join(OUT, rel); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'index.html'), html, 'utf8'); };
  const titleOf = w => MONTHLY ? `${cfg.title}（${w.from.slice(0, 4)}年${Number(w.from.slice(5, 7))}月）` : `${cfg.title}（${md(w.from)}〜${md(w.to)}）`;
  const cta = cfg.cta ? `<div class="gn-cta"><b>${esc(cfg.cta.title)}</b><p>${esc(cfg.cta.text)}</p><a class="gn-btn" href="${esc(cfg.cta.href)}">${esc(cfg.cta.label)}</a></div>` : '';
  const urls = [];
  weeks.forEach((w, i) => {
    const by = cfg.categories.map(c => [c, w.items.filter(it => it.cat === c.key)]).filter(([, its]) => its.length);
    const title = titleOf(w);
    const orgs = [...new Set(w.items.map(it => it.org))].join('・');
    const main = `<p class="gn-meta">${esc(cfg.label)}｜${esc(jd(w.made || w.date))}更新</p><h1>${esc(title)}</h1>
      <p>${esc(jd(w.from))}から${esc(jd(w.to))}までに${esc(orgs)}が公表した発表のうち、${esc(cfg.scope)}に関係するもの${w.items.length}件を、分野ごとに並べました。見出しは公表時のままです。中身は各リンク先の原文でご確認ください。</p>
      ${by.map(([c, its]) => `<h2>${esc(c.name)}（${its.length}件）</h2>${c.note ? `<p class="gn-note">${esc(c.note)}</p>` : ''}
        <ul class="gn-items">${its.sort((a, b) => a.date.localeCompare(b.date)).map(it => `<li><a href="${esc(it.url)}" target="_blank" rel="noopener">${esc(it.title)}</a><small>${esc(jd(it.date))}・${esc(it.org)}${it.dept ? ' ' + esc(it.dept) : ''}</small></li>`).join('')}</ul>`).join('')}
      <div class="gn-box">出典：${esc(orgs)}のウェブサイト（${cfg.sources.map(s => SOURCE_NAME[s]).join('・')}）。公表日・見出しを${esc(cfg.siteName)}が分野ごとに整理して掲載しています。${esc(cfg.footnote || '')}</div>
      ${cta}
      ${weeks.length > 1 ? `<h2>これまでのまとめ</h2><ul class="gn-items">${weeks.filter(x => x !== w).slice(0, 8).map(x => `<li><a href="${BASE}${x.date}/">${esc(titleOf(x))}</a><small>${x.items.length}件</small></li>`).join('')}</ul><p><a href="${BASE}">一覧を見る →</a></p>` : ''}`;
    write(w.date, page({ title, desc: `${title}。${cfg.scope}に関係する${orgs}の発表${w.items.length}件を、公表日・見出し・リンクで分野ごとにまとめました。`.slice(0, 160), canon: `${BASE}${w.date}/`, main }));
    urls.push([`${BASE}${w.date}/`, w.made || w.date]);
  });
  const idx = `<h1>${esc(cfg.indexTitle)}</h1><p>${esc(cfg.indexLead)}</p>
    <ul class="gn-items">${weeks.map(w => `<li><a href="${BASE}${w.date}/">${esc(titleOf(w))}</a><small>${esc(jd(w.made || w.date))}更新・${w.items.length}件</small></li>`).join('')}</ul>${cta}`;
  write('', page({ title: cfg.indexTitle, desc: cfg.indexLead.slice(0, 160), canon: BASE, main: idx }));
  urls.unshift([BASE, weeks[0].date]);
  fs.writeFileSync(path.join(OUT, 'sitemap.xml'), '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
    + urls.map(([u, d]) => `<url><loc>${esc(cfg.site + u)}</loc><lastmod>${d}</lastmod></url>`).join('\n') + '\n</urlset>\n', 'utf8');
  console.log(`news/ を作りました：${weeks.length}本`);
}

/* period: "week"（既定）＝回した日の前の月〜日を1本／"month"＝回した日の前の月を1本（その月に初めて回したとき）。
   月1回でも毎週回す：RSS は直近2週間しか載らないので、毎週 _gov-news/_buffer.json に貯めておき、月が替わったら使う */
const MONTHLY = cfg.period === 'month';
(async () => {
  if(!opt('--build-only')){
    let from, to, key;
    if(MONTHLY){ const first = today.slice(0, 8) + '01'; to = addDays(first, -1); from = to.slice(0, 8) + '01'; key = to.slice(0, 7); }
    else { to = addDays(today, -1); from = addDays(today, -7); key = today; }
    const unit = MONTHLY ? 'この月' : 'この週';
    const file = path.join(DATA, `${key}.json`), bufFile = path.join(DATA, '_buffer.json');
    const buffered = MONTHLY && fs.existsSync(bufFile) ? JSON.parse(fs.readFileSync(bufFile, 'utf8')) : [];
    let all = buffered.slice();
    const need = DRY || !fs.existsSync(file);
    if(need || MONTHLY){
      for(const s of cfg.sources){
        if(!need && s !== 'mhlwRss') continue;                     /* 取り込み済みの月は RSS を貯めるだけ */
        all = all.concat(await SOURCES[s](MONTHLY && !need ? addDays(today, -14) : from, MONTHLY && !need ? today : to));
      }
    }
    if(MONTHLY && !DRY){                                          /* 先月より前は捨てて貯め直す */
      const seenB = new Set(), keep = from;
      const buf = all.filter(it => it.date >= keep && !seenB.has(it.url) && seenB.add(it.url));
      fs.mkdirSync(DATA, { recursive: true }); fs.writeFileSync(bufFile, JSON.stringify(buf, null, 1) + '\n', 'utf8');
    }
    if(!need){ console.log(`${key} は取り込み済みです`); }
    else {
      const seen = new Set();
      const inRange = all.filter(it => it.date >= from && it.date <= to);
      const items = pick(inRange).filter(it => !seen.has(it.url) && seen.add(it.url));
      console.log(`${from}〜${to}：全${inRange.length}件中 ${items.length}件を拾いました`);
      if(DRY) items.forEach(it => console.log(`  [${it.cat}] ${it.date} ${it.dept} ${it.title}`));
      if(!DRY){ fs.mkdirSync(DATA, { recursive: true }); fs.writeFileSync(file, JSON.stringify({ date: key, made: realToday, from, to, items }, null, 1) + '\n', 'utf8'); }
      if(!items.length) console.log(`${unit}は該当する発表がありませんでした（ページは作りません）`);
    }
  }
  build();
})().catch(e => { console.error(e); process.exit(1); });
