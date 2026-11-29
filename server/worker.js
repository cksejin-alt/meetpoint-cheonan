// 미팅포인트 게시판·사진 제보·클릭 통계 서버 (Cloudflare Worker)
// 배포: Cloudflare 대시보드 → Workers & Pages → Create → Worker 이름 "meetpoint-api" → Edit code에 이 파일 전체 붙여 넣기 → Deploy
// 설정 (Worker → Settings → Bindings / Variables):
//   1) KV 네임스페이스 하나 만들어(예: meetpoint-data) 변수 이름 MP 로 연결
//   2) Secret 변수 ADMIN_KEY : 캡틴만 아는 관리 비밀번호 (관리 페이지에서 글 숨기기·사진 승인할 때 사용)
// 주소: https://meetpoint-api.bojang-plan.workers.dev
//
// 개인정보: 이름·연락처를 받지 않는다. 글에 전화번호 모양이 있으면 가린다. IP는 저장하지 않고, 도배 방지에만 하루 단위 해시로 잠깐 쓴다.
// 클릭 통계: 방문 한 번에 '무엇을 몇 번 눌렀는지' 묶음 1건만 저장(익명). 120일 뒤 자동 삭제.

const SITE = "https://cksejin-alt.github.io";
const DAY = 86400;
const MAX_TEXT = 600, MAX_PHOTO = 450 * 1024; // 사진은 브라우저에서 줄여서 보냄
const json = (o, s = 200, h = {}) => new Response(JSON.stringify(o), { status: s, headers: { "Content-Type": "application/json; charset=utf-8", ...h } });
function cors(origin) {
  const ok = origin === SITE || /^http:\/\/localhost(:\d+)?$/.test(origin);
  return { "Access-Control-Allow-Origin": ok ? origin : SITE, "Access-Control-Allow-Methods": "GET,POST,OPTIONS", "Access-Control-Allow-Headers": "Content-Type", "Vary": "Origin" };
}
const allowed = o => o === SITE || /^http:\/\/localhost(:\d+)?$/.test(o);
const rid = n => [...crypto.getRandomValues(new Uint8Array(n))].map(b => "abcdefghijkmnopqrstuvwxyz23456789"[b % 33]).join("");
const kst = (t = Date.now()) => new Date(t + 9 * 3600e3).toISOString().slice(0, 10);
const clean = (s, n) => String(s || "").replace(/[<>]/g, "").replace(/0\d{1,2}[-.\s]?\d{3,4}[-.\s]?\d{4}/g, "[연락처 가림]").trim().slice(0, n);
async function hash(s) { const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)); return [...new Uint8Array(b)].slice(0, 8).map(x => x.toString(16).padStart(2, "0")).join(""); }
async function listAll(env, prefix, max = 5000) {
  const out = []; let cursor;
  do { const r = await env.MP.list({ prefix, cursor, limit: 1000 }); out.push(...r.keys); cursor = r.list_complete ? null : r.cursor; } while (cursor && out.length < max);
  return out;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url), path = url.pathname, origin = req.headers.get("Origin") || "";
    const H = cors(origin);
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: H });

    // ── 게시판 글쓰기 ─────────────────────────────
    if (req.method === "POST" && path === "/board") {
      if (!allowed(origin)) return json({ error: "forbidden" }, 403, H);
      let b; try { b = await req.json(); } catch (e) { return json({ error: "형식 오류" }, 400, H); }
      const text = clean(b.text, MAX_TEXT), place = clean(b.place, 60);
      if (!text && !place) return json({ error: "내용을 적어 주세요" }, 400, H);
      // 도배 방지: 같은 사람(하루 해시) 하루 20건까지
      const who = await hash((req.headers.get("CF-Connecting-IP") || "") + kst());
      const cntKey = "rl:" + who, cnt = +(await env.MP.get(cntKey) || 0);
      if (cnt >= 20) return json({ error: "오늘은 글을 너무 많이 쓰셨어요. 내일 다시 써 주세요." }, 429, H);
      await env.MP.put(cntKey, String(cnt + 1), { expirationTtl: DAY });
      const id = Date.now().toString(36) + rid(4);
      const post = { id, t: Date.now(), city: clean(b.city, 20), kind: ["추가요청", "정보수정", "추천후기"].includes(b.kind) ? b.kind : "추가요청",
        place, area: clean(b.area, 30), placeId: clean(b.placeId, 20), nick: clean(b.nick, 12) || "영업인", text, likes: 0, hidden: false, photo: "" };
      if (b.photo && typeof b.photo === "string" && b.photo.startsWith("data:image/") && b.consent === true) {
        if (b.photo.length > MAX_PHOTO * 1.4) return json({ error: "사진이 너무 커요" }, 413, H);
        await env.MP.put("p:" + id, b.photo);
        post.photo = "pending"; // 캡틴 승인 전에는 안 보임
      }
      await env.MP.put("b:" + id, JSON.stringify(post));
      return json({ ok: true, id, photoPending: post.photo === "pending" }, 200, H);
    }
    // ── 게시판 읽기 ─────────────────────────────
    if (req.method === "GET" && path === "/board") {
      const city = url.searchParams.get("city") || "";
      const keys = (await listAll(env, "b:", 2000)).map(k => k.name).sort().reverse().slice(0, 300);
      const posts = (await Promise.all(keys.map(k => env.MP.get(k, "json")))).filter(p => p && !p.hidden && (!city || p.city === city))
        .slice(0, 100).map(p => ({ ...p, photo: p.photo === "ok" ? `${url.origin}/photo/${p.id}` : "" }));
      return json({ posts }, 200, { ...H, "Cache-Control": "max-age=30" });
    }
    if (req.method === "POST" && path === "/like") {
      if (!allowed(origin)) return json({ error: "forbidden" }, 403, H);
      const { id } = await req.json().catch(() => ({})); const p = id && await env.MP.get("b:" + id, "json");
      if (!p) return json({ error: "없음" }, 404, H);
      p.likes = (p.likes || 0) + 1; await env.MP.put("b:" + id, JSON.stringify(p)); return json({ ok: true, likes: p.likes }, 200, H);
    }
    // ── 사진 (승인된 것만) ─────────────────────────
    if (req.method === "GET" && path.startsWith("/photo/")) {
      const id = path.slice(7), p = await env.MP.get("b:" + id, "json");
      if (!p || p.photo !== "ok" || p.hidden) return new Response("not found", { status: 404 });
      const d = await env.MP.get("p:" + id); if (!d) return new Response("not found", { status: 404 });
      const [meta, b64] = d.split(","); const type = (meta.match(/data:(image\/[a-z]+)/) || [])[1] || "image/jpeg";
      return new Response(Uint8Array.from(atob(b64), c => c.charCodeAt(0)), { headers: { "Content-Type": type, "Cache-Control": "public, max-age=86400" } });
    }
    // 장소별 대표사진(승인된 제보 사진)
    if (req.method === "GET" && path === "/placephotos") {
      const m = await env.MP.get("placephotos", "json") || {};
      const city = url.searchParams.get("city"); const out = {};
      for (const [pid, v] of Object.entries(m)) if (!city || v.city === city) out[pid] = `${url.origin}/photo/${v.post}`;
      return json(out, 200, { ...H, "Cache-Control": "max-age=60" });
    }
    // ── 클릭 기록 (방문 한 번에 묶음 1건) ─────────────
    if (req.method === "POST" && path === "/e") {
      if (!allowed(origin)) return new Response(null, { status: 204, headers: H });
      let b; try { b = JSON.parse(await req.text()); } catch (e) { return new Response(null, { status: 204, headers: H }); }
      const ev = {}; let n = 0;
      for (const [k, v] of Object.entries(b.ev || {})) { if (n++ > 120) break; ev[clean(k, 80)] = Math.min(+v || 0, 200); }
      if (!Object.keys(ev).length) return new Response(null, { status: 204, headers: H });
      await env.MP.put(`e:${kst()}:${rid(8)}`, JSON.stringify({ city: clean(b.city, 20), mobile: !!b.mobile, ev }), { expirationTtl: 120 * DAY });
      return new Response(null, { status: 204, headers: H });
    }
    // ── 통계 (익명 합계라 누구나 읽어도 됨) ─────────────
    if (req.method === "GET" && path === "/stats") {
      const days = Math.min(+url.searchParams.get("days") || 7, 60), from = kst(Date.now() - (days - 1) * DAY * 1000);
      const keys = (await listAll(env, "e:", 20000)).filter(k => k.name.slice(2, 12) >= from);
      const tot = {}, byDay = {}, byCity = {}; let visits = 0, mobile = 0;
      for (let i = 0; i < keys.length; i += 50) {
        const batch = await Promise.all(keys.slice(i, i + 50).map(k => env.MP.get(k.name, "json").then(v => [k.name.slice(2, 12), v])));
        for (const [d, v] of batch) { if (!v) continue; visits++; if (v.mobile) mobile++; byDay[d] = (byDay[d] || 0) + 1; byCity[v.city] = (byCity[v.city] || 0) + 1;
          for (const [k, c] of Object.entries(v.ev)) tot[k] = (tot[k] || 0) + c; }
      }
      const top = Object.entries(tot).sort((a, b) => b[1] - a[1]);
      const posts = (await listAll(env, "b:", 2000)).filter(k => +parseInt(k.name.slice(2, 10), 36) >= Date.now() - days * DAY * 1000).length;
      return json({ from, to: kst(), visits, mobile, byDay, byCity, posts, top: top.slice(0, 80) }, 200, H);
    }
    // ── 관리 (ADMIN_KEY 필요) ─────────────────────
    if (req.method === "POST" && path === "/admin") {
      const b = await req.json().catch(() => ({}));
      if (!env.ADMIN_KEY || b.key !== env.ADMIN_KEY) return json({ error: "관리 비밀번호가 틀립니다" }, 401, H);
      if (b.action === "list") {
        const keys = (await listAll(env, "b:", 2000)).map(k => k.name).sort().reverse().slice(0, 300);
        const posts = (await Promise.all(keys.map(k => env.MP.get(k, "json")))).filter(Boolean);
        return json({ posts: posts.map(p => ({ ...p, photoUrl: p.photo ? `${url.origin}/admin-photo/${p.id}?k=${encodeURIComponent(b.key)}` : "" })) }, 200, H);
      }
      const p = b.id && await env.MP.get("b:" + b.id, "json"); if (!p) return json({ error: "글 없음" }, 404, H);
      if (b.action === "hide") p.hidden = true;
      if (b.action === "show") p.hidden = false;
      if (b.action === "approvePhoto") p.photo = "ok";
      if (b.action === "rejectPhoto") { p.photo = ""; await env.MP.delete("p:" + p.id); }
      if (b.action === "setPlacePhoto") { // 승인 사진을 그 장소의 대표사진으로
        if (p.photo !== "ok" || !b.placeId) return json({ error: "승인된 사진과 장소 id가 필요해요" }, 400, H);
        const m = await env.MP.get("placephotos", "json") || {}; m[b.placeId] = { post: p.id, city: p.city }; await env.MP.put("placephotos", JSON.stringify(m));
      }
      await env.MP.put("b:" + p.id, JSON.stringify(p)); return json({ ok: true, post: p }, 200, H);
    }
    if (req.method === "GET" && path.startsWith("/admin-photo/")) {
      if (!env.ADMIN_KEY || url.searchParams.get("k") !== env.ADMIN_KEY) return new Response("forbidden", { status: 403 });
      const d = await env.MP.get("p:" + path.slice(13)); if (!d) return new Response("not found", { status: 404 });
      const [meta, b64] = d.split(","); const type = (meta.match(/data:(image\/[a-z]+)/) || [])[1] || "image/jpeg";
      return new Response(Uint8Array.from(atob(b64), c => c.charCodeAt(0)), { headers: { "Content-Type": type, "Cache-Control": "no-store" } });
    }
    return json({ ok: true, service: "meetpoint-api" }, 200, H);
  }
};
