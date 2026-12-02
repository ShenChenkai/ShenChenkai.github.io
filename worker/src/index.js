/**
 * Music admin backend (Cloudflare Worker).
 *
 * Responsibilities:
 *  - Verify the admin password (stored as a Worker secret).
 *  - Resolve song metadata from Apple Music / QQ Music URLs (server-side, no CORS).
 *  - Read / write data/music.json in the GitHub repo (token stored as a secret).
 *  - Accept public guestbook messages into data/guestbook.json (honeypot + rate limit).
 *  - Record public visits (IP, path, timestamp only) in Workers KV — not GitHub,
 *    so a visit cannot trigger a Pages rebuild loop.
 *  - Authenticated upload/replace of static/files/cv.pdf and transcript.pdf,
 *    data/gpa.json, data/about.json, and static/images/portrait.jpg, via the
 *    GitHub Contents API (writes the site repo main branch).
 *  - Authenticated image uploads to R2: album photos under life/ (POST
 *    /api/life-upload) and thought images under thoughts/ (POST
 *    /api/thought-upload). Public GET /img/<key> serves both prefixes.
 *    Album metadata lives in data/life.json; thought posts in data/thoughts.json.
 *
 * Secrets (set via `wrangler secret put` or the dashboard):
 *  - ADMIN_PASSWORD : the password you type in /admin/
 *  - GITHUB_TOKEN   : a fine-grained PAT with Contents: Read and write on the repo
 *
 * Vars (wrangler.toml [vars], optional — defaults below):
 *  - GH_OWNER, GH_REPO, GH_BRANCH, DATA_PATH
 */

const DEFAULTS = {
  GH_OWNER: "ShenChenkai",
  GH_REPO: "ShenChenkai.github.io",
  GH_BRANCH: "main",
  DATA_PATH: "data/music.json",
  SITE_PATH: "data/site.json",
  THOUGHTS_PATH: "data/thoughts.json",
  GUESTBOOK_PATH: "data/guestbook.json",
  LIFE_PATH: "data/life.json",
  TECH_DIR: "content/tech",
  GPA_PATH: "data/gpa.json",
  CV_PATH: "static/files/cv.pdf",
  TRANSCRIPT_PATH: "static/files/transcript.pdf",
  PORTRAIT_PATH: "static/images/portrait.jpg",
  ABOUT_PATH: "data/about.json",
};

// Known palette ids (must match the CSS in static/css/main.css).
const PALETTES = [
  "midnight", "stone", "dusk", "forest", "ink", "claude", "linear", "vercel", "raycast",
  "newjeans1", "newjeans2", "newjeans3", "newjeans4",
  "newjeans5", "newjeans6", "newjeans7", "newjeans8",
];

// Known body-font ids (must match the [data-font] rules in static/css/main.css).
const FONTS = ["sans", "serif", "mono"];

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request);
    if (request.method === "OPTIONS") return new Response(null, { headers: cors });

    const url = new URL(request.url);
    try {
      // Public: serve album and thought images from R2 (no auth — images are public).
      // Keys keep their prefixes: life/... for album photos, thoughts/... for
      // images attached to a thought. Existing life/ URLs must keep working.
      if (url.pathname.startsWith("/img/") && request.method === "GET") {
        const key = decodeURIComponent(url.pathname.slice("/img/".length));
        const obj = await env.LIFE_BUCKET.get(key);
        if (!obj) return new Response("Not found", { status: 404 });
        const headers = new Headers();
        obj.writeHttpMetadata(headers);
        headers.set("etag", obj.httpEtag);
        headers.set("cache-control", "public, max-age=31536000, immutable");
        return new Response(obj.body, { headers });
      }

      if (url.pathname === "/api/login" && request.method === "POST") {
        const ip = request.headers.get("CF-Connecting-IP") || "unknown";
        if (loginBlocked(ip)) throw httpErr(429, "尝试次数太多，请 15 分钟后再来。");
        try {
          requireAuth(request, env);
        } catch (e) {
          noteLoginFailure(ip);
          throw e;
        }
        clearLoginFailures(ip);
        return json({ ok: true }, 200, cors);
      }

      if (url.pathname === "/api/life-upload" && request.method === "POST") {
        requireAuth(request, env);
        const imageUrl = await putPublicImage(env, request, "life");
        return json({ ok: true, url: imageUrl }, 200, cors);
      }

      if (url.pathname === "/api/thought-upload" && request.method === "POST") {
        requireAuth(request, env);
        const imageUrl = await putPublicImage(env, request, "thoughts");
        return json({ ok: true, url: imageUrl }, 200, cors);
      }

      if (url.pathname === "/api/resolve" && request.method === "POST") {
        requireAuth(request, env);
        const { url: musicUrl } = await request.json();
        const album = await resolveMetadata(musicUrl);
        return json({ ok: true, album }, 200, cors);
      }

      if (url.pathname === "/api/albums") {
        requireAuth(request, env);
        const cfg = config(env);

        if (request.method === "GET") {
          const { data } = await ghGet(cfg, env, cfg.path);
          return json({ ok: true, albums: asAlbums(data) }, 200, cors);
        }
        if (request.method === "POST") {
          const { album } = await request.json();
          if (!album || !album.title) throw httpErr(400, "缺少标题");
          const { data, sha } = await ghGet(cfg, env, cfg.path);
          const albums = asAlbums(data);
          albums.push(normalizeAlbum(album));
          await ghPut(cfg, env, cfg.path, { albums }, sha, "Add album: " + album.title);
          return json({ ok: true, albums }, 200, cors);
        }
        if (request.method === "DELETE") {
          const { index } = await request.json();
          const { data, sha } = await ghGet(cfg, env, cfg.path);
          const albums = asAlbums(data);
          if (index < 0 || index >= albums.length) throw httpErr(400, "下标越界");
          const removed = albums.splice(index, 1)[0];
          await ghPut(cfg, env, cfg.path, { albums }, sha, "Remove album: " + (removed?.title || index));
          return json({ ok: true, albums }, 200, cors);
        }
      }

      if (url.pathname === "/api/config") {
        requireAuth(request, env);
        const cfg = config(env);

        if (request.method === "GET") {
          const { data } = await ghGet(cfg, env, cfg.sitePath);
          return json({ ok: true, config: normalizeConfig(data) }, 200, cors);
        }
        if (request.method === "POST") {
          const body = await request.json();
          const palette = String(body.defaultPalette || "");
          const mode = body.defaultMode === "light" ? "light" : "dark";
          if (!PALETTES.includes(palette)) throw httpErr(400, "未知配色: " + palette);
          const { data, sha } = await ghGet(cfg, env, cfg.sitePath);
          const next = normalizeConfig(data);
          next.defaultPalette = palette;
          next.defaultMode = mode;
          if (body.defaultFont) {
            if (!FONTS.includes(body.defaultFont)) throw httpErr(400, "未知字体: " + body.defaultFont);
            next.defaultFont = body.defaultFont;
          }
          if (body.particles) next.particles = normalizeParticles(body.particles);
          await ghPut(cfg, env, cfg.sitePath, next, sha, "Update site config: " + palette + "/" + mode);
          return json({ ok: true, config: next }, 200, cors);
        }
      }

      if (url.pathname === "/api/x-fetch" && request.method === "POST") {
        requireAuth(request, env);
        const { url: xUrl } = await request.json();
        const tweet = await fetchTweet(xUrl);
        return json({ ok: true, ...tweet }, 200, cors);
      }

      if (url.pathname === "/api/thoughts") {
        requireAuth(request, env);
        const cfg = config(env);

        if (request.method === "GET") {
          const { data } = await ghGet(cfg, env, cfg.thoughtsPath);
          return json({ ok: true, posts: asPosts(data) }, 200, cors);
        }
        if (request.method === "POST") {
          const { post } = await request.json();
          if (!post || !String(post.body || "").trim()) throw httpErr(400, "内容不能为空");
          const { data, sha } = await ghGet(cfg, env, cfg.thoughtsPath);
          const posts = asPosts(data);
          const item = normalizeThought(post);
          posts.unshift(item);
          await ghPut(cfg, env, cfg.thoughtsPath, { posts }, sha, "Add thought" + (item.title ? ": " + item.title : ""));
          return json({ ok: true, posts }, 200, cors);
        }
        if (request.method === "DELETE") {
          const { id } = await request.json();
          const { data, sha } = await ghGet(cfg, env, cfg.thoughtsPath);
          const posts = asPosts(data);
          const idx = posts.findIndex((p) => p.id === id);
          if (idx < 0) throw httpErr(400, "未找到该条想法");
          const removed = posts.splice(idx, 1)[0];
          await ghPut(cfg, env, cfg.thoughtsPath, { posts }, sha, "Remove thought: " + (removed.title || removed.id));
          return json({ ok: true, posts }, 200, cors);
        }
      }

      // Guestbook: GET is public (data is public on GitHub anyway); POST is the
      // one unauthenticated write — protected by honeypot + per-IP rate limit.
      if (url.pathname === "/api/guestbook") {
        const cfg = config(env);

        if (request.method === "GET") {
          const { data } = await ghGet(cfg, env, cfg.guestbookPath);
          return json({ ok: true, messages: asMessages(data) }, 200, cors);
        }
        if (request.method === "POST") {
          const body = await request.json();
          // Honeypot: humans never fill the hidden "website" field. Pretend
          // success so bots learn nothing, and store nothing.
          if (String(body.website || "").trim()) {
            return json({ ok: true }, 200, cors);
          }
          const ip = request.headers.get("CF-Connecting-IP") || "unknown";
          if (guestbookLimited(ip)) throw httpErr(429, "留言太频繁了，请一小时后再来。");
          const item = normalizeMessage(body);
          const { data, sha } = await ghGet(cfg, env, cfg.guestbookPath);
          const messages = asMessages(data);
          messages.unshift(item);
          if (messages.length > 500) messages.length = 500;
          await ghPut(cfg, env, cfg.guestbookPath, { messages }, sha, "Add guestbook message from " + item.name);
          return json({ ok: true, message: item }, 200, cors);
        }
        if (request.method === "DELETE") {
          requireAuth(request, env);
          const { id } = await request.json();
          const { data, sha } = await ghGet(cfg, env, cfg.guestbookPath);
          const messages = asMessages(data);
          const idx = messages.findIndex((m) => m.id === id);
          if (idx < 0) throw httpErr(400, "未找到该条留言");
          const removed = messages.splice(idx, 1)[0];
          await ghPut(cfg, env, cfg.guestbookPath, { messages }, sha, "Remove guestbook message: " + removed.id);
          return json({ ok: true, messages }, 200, cors);
        }
      }

      if (url.pathname === "/api/categories") {
        requireAuth(request, env);
        const cfg = config(env);

        if (request.method === "GET") {
          const categories = await listCategories(cfg, env);
          return json({ ok: true, categories }, 200, cors);
        }
        if (request.method === "POST") {
          const { category } = await request.json();
          const created = await createCategory(cfg, env, category || {});
          return json({ ok: true, category: created }, 200, cors);
        }
      }

      if (url.pathname.startsWith("/api/categories/")) {
        requireAuth(request, env);
        const cfg = config(env);
        const slug = decodeURIComponent(url.pathname.slice("/api/categories/".length));

        if (request.method === "DELETE") {
          await deleteCategory(cfg, env, slug);
          return json({ ok: true }, 200, cors);
        }
      }

      if (url.pathname === "/api/life") {
        requireAuth(request, env);
        const cfg = config(env);

        if (request.method === "GET") {
          const { data } = await ghGet(cfg, env, cfg.lifePath);
          return json({ ok: true, posts: asLifePosts(data) }, 200, cors);
        }
        if (request.method === "POST") {
          const { post } = await request.json();
          const item = normalizeLifePost(post || {});
          if (!item.text && item.images.length === 0) throw httpErr(400, "文字和照片至少要有一样");
          const { data, sha } = await ghGet(cfg, env, cfg.lifePath);
          const posts = asLifePosts(data);
          posts.unshift(item);
          await ghPut(cfg, env, cfg.lifePath, { posts }, sha, "Add life post");
          return json({ ok: true, posts }, 200, cors);
        }
        if (request.method === "PUT") {
          const { post } = await request.json();
          const id = String((post && post.id) || "").trim();
          if (!id) throw httpErr(400, "缺少 id");
          const item = normalizeLifePost(post || {});
          if (!item.text && item.images.length === 0) throw httpErr(400, "文字和照片至少要有一样");
          const { data, sha } = await ghGet(cfg, env, cfg.lifePath);
          const posts = asLifePosts(data);
          const idx = posts.findIndex((p) => p.id === id);
          if (idx < 0) throw httpErr(400, "未找到该条");
          posts[idx] = item;
          await ghPut(cfg, env, cfg.lifePath, { posts }, sha, "Edit life post: " + id);
          return json({ ok: true, posts }, 200, cors);
        }
        if (request.method === "DELETE") {
          const { id } = await request.json();
          const { data, sha } = await ghGet(cfg, env, cfg.lifePath);
          const posts = asLifePosts(data);
          const idx = posts.findIndex((p) => p.id === id);
          if (idx < 0) throw httpErr(400, "未找到该条");
          posts.splice(idx, 1);
          await ghPut(cfg, env, cfg.lifePath, { posts }, sha, "Remove life post: " + id);
          return json({ ok: true, posts }, 200, cors);
        }
      }

      if (url.pathname === "/api/notes") {
        requireAuth(request, env);
        const cfg = config(env);

        if (request.method === "GET") {
          const category = url.searchParams.get("category") || "";
          const notes = await listNotes(cfg, env, category);
          return json({ ok: true, notes }, 200, cors);
        }
        if (request.method === "POST") {
          const { note } = await request.json();
          const category = String((note && note.category) || "").trim().toLowerCase();
          const created = await createNote(cfg, env, category, note || {});
          return json({ ok: true, note: created }, 200, cors);
        }
      }

      if (url.pathname.startsWith("/api/notes/")) {
        requireAuth(request, env);
        const cfg = config(env);
        const rest = decodeURIComponent(url.pathname.slice("/api/notes/".length));
        const [category = "", slug = ""] = rest.split("/");

        if (request.method === "GET") {
          const note = await getNote(cfg, env, category, slug);
          return json({ ok: true, note }, 200, cors);
        }
        if (request.method === "PUT") {
          const { note } = await request.json();
          const updated = await updateNote(cfg, env, category, slug, note || {});
          return json({ ok: true, note: updated }, 200, cors);
        }
        if (request.method === "DELETE") {
          await deleteNote(cfg, env, category, slug);
          return json({ ok: true }, 200, cors);
        }
      }

      if (url.pathname === "/api/visits") {
        if (!env.VISITS) throw httpErr(500, "服务端未绑定访客记录存储");
        if (request.method === "GET") {
          requireAuth(request, env);
          return json(await visitsPayload(env), 200, cors);
        }
        if (request.method === "POST") {
          let body = {};
          try { body = await request.json(); } catch { body = {}; }
          const path = normalizeVisitPath(body && body.path);
          if (skipVisitPath(path)) {
            return json({ ok: true, skipped: true }, 200, cors);
          }
          const ip = request.headers.get("CF-Connecting-IP") || "";
          // Silently drop writes past the per-IP hourly cap: a page beacon
          // ignores the response anyway, and this keeps KV write quota safe.
          if (visitLimited(ip)) {
            return json({ ok: true, skipped: true }, 200, cors);
          }
          const event = { ip, path, at: nowIsoShanghai() };
          await recordVisit(env, event);
          return json({ ok: true, visit: event }, 200, cors);
        }
      }

      if (url.pathname === "/api/gpa") {
        requireAuth(request, env);
        const cfg = config(env);
        if (request.method === "GET") {
          const { data } = await ghGet(cfg, env, cfg.gpaPath);
          const empty = !data || !Array.isArray(data.years) || !data.years.length;
          return json({ ok: true, source: "worker", gpa: empty ? defaultGpa() : normalizeGpa(data) }, 200, cors);
        }
        if (request.method === "PUT" || request.method === "POST") {
          const body = await request.json();
          const gpa = normalizeGpa(body && body.gpa && typeof body.gpa === "object" ? body.gpa : body);
          const { sha } = await ghGet(cfg, env, cfg.gpaPath);
          await ghPut(cfg, env, cfg.gpaPath, gpa, sha, "Update transcript GPA chart figures");
          return json({ ok: true, source: "worker", gpa }, 200, cors);
        }
      }

      if (url.pathname === "/api/documents" && request.method === "GET") {
        requireAuth(request, env);
        const cfg = config(env);
        const files = {};
        for (const kind of ["cv", "transcript"]) {
          const path = kind === "cv" ? cfg.cvPath : cfg.transcriptPath;
          const st = await ghStat(cfg, env, path);
          files[kind] = {
            kind,
            path,
            url: kind === "cv" ? "/files/cv.pdf" : "/files/transcript.pdf",
            exists: st.exists,
            size: st.size || 0,
          };
        }
        return json({ ok: true, source: "worker", files }, 200, cors);
      }

      if (url.pathname.startsWith("/api/documents/")) {
        requireAuth(request, env);
        const kind = url.pathname.slice("/api/documents/".length);
        if (kind !== "cv" && kind !== "transcript") throw httpErr(404, "unknown document");
        if (request.method === "PUT" || request.method === "POST") {
          const cfg = config(env);
          const path = kind === "cv" ? cfg.cvPath : cfg.transcriptPath;
          const buf = await request.arrayBuffer();
          if (!buf.byteLength) throw httpErr(400, "empty file");
          if (buf.byteLength > 5 * 1024 * 1024) throw httpErr(413, "PDF too large (max 5 MB)");
          const bytes = new Uint8Array(buf);
          if (!isPdfBytes(bytes, request.headers.get("content-type") || "")) {
            throw httpErr(400, "only a PDF file is accepted");
          }
          const st = await ghStat(cfg, env, path);
          const label = kind === "cv" ? "CV" : "transcript";
          await ghPutBinary(cfg, env, path, bytes, st.sha, "Update " + label + " PDF");
          return json({
            ok: true,
            source: "worker",
            file: { kind, path, url: kind === "cv" ? "/files/cv.pdf" : "/files/transcript.pdf", exists: true, size: bytes.length },
          }, 200, cors);
        }
      }

      if (url.pathname === "/api/portrait") {
        requireAuth(request, env);
        const cfg = config(env);
        if (request.method === "GET") {
          const st = await ghStat(cfg, env, cfg.portraitPath);
          return json({
            ok: true,
            source: "worker",
            file: {
              kind: "portrait",
              path: cfg.portraitPath,
              url: "/images/portrait.jpg",
              rel: "images/portrait.jpg",
              exists: st.exists,
              size: st.size || 0,
            },
          }, 200, cors);
        }
        if (request.method === "PUT" || request.method === "POST") {
          const buf = await request.arrayBuffer();
          if (!buf.byteLength) throw httpErr(400, "empty file");
          if (buf.byteLength > 5 * 1024 * 1024) throw httpErr(413, "image too large (max 5 MB)");
          const bytes = new Uint8Array(buf);
          const kind = imageKind(bytes);
          if (!isImageBytes(bytes, request.headers.get("content-type") || "")) {
            throw httpErr(400, "only JPEG, PNG, or WebP is accepted");
          }
          if (kind !== "jpeg") throw httpErr(400, "please save a JPEG (the crop tool exports JPEG)");
          const st = await ghStat(cfg, env, cfg.portraitPath);
          await ghPutBinary(cfg, env, cfg.portraitPath, bytes, st.sha, "Update homepage portrait");
          const about = await ghGet(cfg, env, cfg.aboutPath);
          if (about.data && about.data.portrait !== "images/portrait.jpg") {
            const next = Object.assign({}, about.data, { portrait: "images/portrait.jpg" });
            await ghPut(cfg, env, cfg.aboutPath, next, about.sha, "Set homepage portrait path");
          }
          return json({
            ok: true,
            source: "worker",
            file: { kind: "portrait", path: cfg.portraitPath, url: "/images/portrait.jpg", rel: "images/portrait.jpg", exists: true, size: bytes.length },
          }, 200, cors);
        }
      }


      if (url.pathname === "/api/about") {
        requireAuth(request, env);
        const cfg = config(env);
        if (request.method === "GET") {
          const { data } = await ghGet(cfg, env, cfg.aboutPath);
          const src = data && typeof data === "object" && !Array.isArray(data) ? data : {};
          return json({ ok: true, source: "worker", about: normalizeAbout(src) }, 200, cors);
        }
        if (request.method === "PUT" || request.method === "POST") {
          const body = await request.json();
          const about = normalizeAbout(body);
          const { sha } = await ghGet(cfg, env, cfg.aboutPath);
          await ghPut(cfg, env, cfg.aboutPath, about, sha, "Update homepage about content");
          return json({ ok: true, source: "worker", about }, 200, cors);
        }
      }

      return json({ error: "Not found" }, 404, cors);
    } catch (e) {
      const status = e && e.status ? e.status : 500;
      return json({ error: String(e && e.message ? e.message : e) }, status, cors);
    }
  },
};

// ── auth & helpers ──────────────────────────────────────────
function config(env) {
  return {
    owner: env.GH_OWNER || DEFAULTS.GH_OWNER,
    repo: env.GH_REPO || DEFAULTS.GH_REPO,
    branch: env.GH_BRANCH || DEFAULTS.GH_BRANCH,
    path: env.DATA_PATH || DEFAULTS.DATA_PATH,
    sitePath: env.SITE_PATH || DEFAULTS.SITE_PATH,
    thoughtsPath: env.THOUGHTS_PATH || DEFAULTS.THOUGHTS_PATH,
    guestbookPath: env.GUESTBOOK_PATH || DEFAULTS.GUESTBOOK_PATH,
    lifePath: env.LIFE_PATH || DEFAULTS.LIFE_PATH,
    techDir: env.TECH_DIR || DEFAULTS.TECH_DIR,
    gpaPath: env.GPA_PATH || DEFAULTS.GPA_PATH,
    cvPath: env.CV_PATH || DEFAULTS.CV_PATH,
    transcriptPath: env.TRANSCRIPT_PATH || DEFAULTS.TRANSCRIPT_PATH,
    portraitPath: env.PORTRAIT_PATH || DEFAULTS.PORTRAIT_PATH,
    aboutPath: env.ABOUT_PATH || DEFAULTS.ABOUT_PATH,
  };
}

function asAlbums(data) {
  return data && Array.isArray(data.albums) ? data.albums : [];
}

function clampNum(n, lo, hi, dflt) {
  n = Number(n);
  if (!isFinite(n)) return dflt;
  return Math.min(hi, Math.max(lo, n));
}

function normalizeParticles(p) {
  p = p || {};
  return {
    gap: clampNum(p.gap, 8, 48, 16),
    dotOpacity: clampNum(p.dotOpacity, 0, 1, 0.28),
    jitter: clampNum(p.jitter, 0, 4, 1),
    wavePeriod: clampNum(p.wavePeriod, 2, 40, 8),
    waveAngle: clampNum(p.waveAngle, 0, 180, 72),
    waveOpacity: clampNum(p.waveOpacity, 0, 1, 0.6),
  };
}

function normalizeConfig(data) {
  const d = data || {};
  return {
    defaultPalette: d.defaultPalette || "midnight",
    defaultMode: d.defaultMode === "light" ? "light" : "dark",
    defaultFont: FONTS.includes(d.defaultFont) ? d.defaultFont : "sans",
    particles: normalizeParticles(d.particles),
  };
}

// Store an image in R2 under a collection prefix (life/ or thoughts/).
// Album photos and thought images share the bucket but must not share a prefix,
// so a new upload cannot land in the wrong collection.
async function putPublicImage(env, request, prefix) {
  const ct = request.headers.get("content-type") || "image/jpeg";
  if (!ct.startsWith("image/")) throw httpErr(400, "只接受图片");
  const ext = ct.includes("png") ? "png" : ct.includes("webp") ? "webp" : ct.includes("gif") ? "gif" : "jpg";
  const safePrefix = prefix === "thoughts" ? "thoughts" : "life";
  const key = `${safePrefix}/${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > 8 * 1024 * 1024) throw httpErr(413, "图片过大（压缩后应 <8MB）");
  await env.LIFE_BUCKET.put(key, bytes, { httpMetadata: { contentType: ct } });
  const origin = new URL(request.url).origin;
  return `${origin}/img/${key}`;
}

function requireAuth(request, env) {
  const auth = request.headers.get("Authorization") || "";
  const pwd = auth.replace(/^Bearer\s+/i, "");
  if (!env.ADMIN_PASSWORD) throw httpErr(500, "服务端未设置 ADMIN_PASSWORD");
  if (!timingSafeEqual(pwd, String(env.ADMIN_PASSWORD))) throw httpErr(401, "密码错误");
}

// XOR over equal-length padded strings so a wrong guess does not return
// early on the first differing character (only the length leaks).
function timingSafeEqual(a, b) {
  a = String(a);
  b = String(b);
  const len = Math.max(a.length, b.length);
  let diff = a.length === b.length ? 0 : 1;
  for (let i = 0; i < len; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

// Best-effort per-IP login failure limit (per isolate memory): 5 failures
// in 15 minutes blocks further attempts, so online guessing is impractical.
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILURES = 5;
const loginFails = new Map();
function loginBlocked(ip) {
  const now = Date.now();
  const fails = (loginFails.get(ip) || []).filter((t) => now - t < LOGIN_WINDOW_MS);
  if (fails.length >= LOGIN_MAX_FAILURES) {
    loginFails.set(ip, fails);
    return true;
  }
  return false;
}
function noteLoginFailure(ip) {
  const now = Date.now();
  const fails = (loginFails.get(ip) || []).filter((t) => now - t < LOGIN_WINDOW_MS);
  fails.push(now);
  loginFails.set(ip, fails);
  if (loginFails.size > 2000) loginFails.clear(); // crude memory guard
}
function clearLoginFailures(ip) {
  loginFails.delete(ip);
}

function httpErr(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

function corsHeaders(request) {
  const origin = request.headers.get("Origin") || "*";
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}

function json(obj, status, cors) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: { "Content-Type": "application/json; charset=utf-8", ...cors },
  });
}

function normalizeTrack(t) {
  const out = {
    title: String(t.title || "").trim(),
    artist: String(t.artist || "").trim(),
  };
  const n = Number(t.trackNumber);
  const d = Number(t.discNumber);
  if (n) out.trackNumber = n;
  if (d && d !== 1) out.discNumber = d;
  const preview = String(t.preview || "").trim();
  const link = String(t.link || "").trim();
  const embed = String(t.embed || "").trim();
  if (preview) out.preview = preview;
  if (link) out.link = link;
  if (embed) out.embed = embed;
  return out;
}

function normalizeAlbum(a) {
  const out = {
    title: String(a.title || "").trim(),
    artist: String(a.artist || "").trim(),
    cover: String(a.cover || "").trim(),
    link: String(a.link || "").trim() || "#",
  };
  const preview = String(a.preview || "").trim();
  const embed = String(a.embed || "").trim();
  const slug = String(a.slug || "").trim();
  const year = Number(a.year);
  if (preview) out.preview = preview;
  if (embed) out.embed = embed;
  if (slug) out.slug = slug;
  if (year) out.year = year;
  if (Array.isArray(a.tracks)) out.tracks = a.tracks.map(normalizeTrack).filter((t) => t.title);
  return out;
}

// ── thoughts ────────────────────────────────────────────────
function asPosts(data) {
  return data && Array.isArray(data.posts) ? data.posts : [];
}

// ── guestbook ───────────────────────────────────────────────
function asMessages(data) {
  return data && Array.isArray(data.messages) ? data.messages : [];
}

function normalizeMessage(m) {
  // Strip control chars from the name: it also lands in the git commit
  // message ("Add guestbook message from …") and must not carry newlines.
  const name = String(m.name || "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 40);
  const body = String(m.body || "").trim().slice(0, 500);
  if (!name || !body) throw httpErr(400, "昵称和留言内容不能为空");
  return {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    name,
    body,
    at: new Date().toISOString(),
  };
}

// Best-effort per-IP limit (per isolate memory): 3 messages per hour.
const GB_WINDOW_MS = 60 * 60 * 1000;
const GB_MAX_PER_HOUR = 3;
const gbHits = new Map();
function guestbookLimited(ip) {
  const now = Date.now();
  const recent = (gbHits.get(ip) || []).filter((t) => now - t < GB_WINDOW_MS);
  if (recent.length >= GB_MAX_PER_HOUR) {
    gbHits.set(ip, recent);
    return true;
  }
  recent.push(now);
  gbHits.set(ip, recent);
  if (gbHits.size > 2000) gbHits.clear(); // crude memory guard
  return false;
}

// Same shape for visit beacons: 60 records per IP per hour is far above
// any human browsing pace, but caps scripted KV-write abuse.
const VISIT_WINDOW_MS = 60 * 60 * 1000;
const VISIT_MAX_PER_HOUR = 60;
const visitHits = new Map();
function visitLimited(ip) {
  const now = Date.now();
  const recent = (visitHits.get(ip) || []).filter((t) => now - t < VISIT_WINDOW_MS);
  if (recent.length >= VISIT_MAX_PER_HOUR) {
    visitHits.set(ip, recent);
    return true;
  }
  recent.push(now);
  visitHits.set(ip, recent);
  if (visitHits.size > 2000) visitHits.clear(); // crude memory guard
  return false;
}

function normalizeThought(p) {
  const type = p.type === "long" ? "long" : "short";
  const images = Array.isArray(p.images)
    ? p.images.map((u) => String(u || "").trim()).filter((u) => u && u.length <= 400).slice(0, 9)
    : [];
  return {
    id: String(p.id || "").trim() || (Date.now().toString(36) + Math.random().toString(36).slice(2, 6)),
    type,
    date: String(p.date || "").trim() || new Date().toISOString(),
    title: type === "long" ? String(p.title || "").trim() : "",
    body: String(p.body || "").trim(),
    images,
    source: p.source === "x" ? "x" : "admin",
    xUrl: String(p.xUrl || "").trim(),
  };
}

// ── life (相册；与想法分列，不进入想法流) ──────────────────
function asLifePosts(data) {
  return data && Array.isArray(data.posts) ? data.posts : [];
}

function normalizeLifePost(p) {
  const images = Array.isArray(p.images)
    ? p.images.map((u) => String(u || "").trim()).filter(Boolean).slice(0, 9)
    : [];
  return {
    id: String(p.id || "").trim() || (Date.now().toString(36) + Math.random().toString(36).slice(2, 6)),
    date: String(p.date || "").trim() || new Date().toISOString(),
    text: String(p.text || "").trim(),
    images,
  };
}

// ── X / Twitter text fetch (syndication endpoint, no auth) ───
// Pulls the post's text. Replies are not exposed by this public
// endpoint, so `replies` is best-effort and usually empty.
async function fetchTweet(xUrl) {
  if (!xUrl) throw httpErr(400, "请提供 X 链接");
  const id = extractTweetId(xUrl);
  if (!id) throw httpErr(400, "无法从链接解析推文 ID");

  const api = `https://cdn.syndication.twimg.com/tweet-result?id=${id}&lang=en&token=${tweetToken(id)}`;
  const res = await fetch(api, {
    headers: { "User-Agent": "Mozilla/5.0", "Accept": "application/json" },
  });
  if (res.status === 404) throw httpErr(404, "推文不存在或不可见（可能是私密账号）");
  if (!res.ok) throw httpErr(502, "X 接口请求失败 " + res.status);
  const data = await res.json().catch(() => null);
  if (!data || data.text == null) throw httpErr(502, "X 接口未返回文本");

  // Trim trailing media t.co links using display_text_range when present.
  let text = String(data.text);
  const range = data.display_text_range;
  if (Array.isArray(range) && range.length === 2) {
    text = Array.from(text).slice(range[0], range[1]).join("");
  }
  const author = data.user ? (data.user.name || data.user.screen_name || "") : "";
  const screen = data.user && data.user.screen_name ? data.user.screen_name : "";
  return {
    text: text.trim(),
    replies: [],
    author,
    xUrl: screen ? `https://x.com/${screen}/status/${id}` : String(xUrl).trim(),
  };
}

function extractTweetId(u) {
  const s = String(u || "").trim();
  const m = s.match(/status(?:es)?\/(\d+)/);
  if (m) return m[1];
  return /^\d+$/.test(s) ? s : "";
}

// Anti-abuse token the embed widget derives from the tweet id.
function tweetToken(id) {
  return ((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, "");
}

// ── metadata resolution ─────────────────────────────────────
async function resolveMetadata(musicUrl) {
  if (!musicUrl) throw httpErr(400, "请提供链接");
  let host = "";
  try { host = new URL(musicUrl).hostname; } catch (e) { throw httpErr(400, "链接无效"); }

  if (host.includes("apple.com")) return resolveApple(musicUrl);
  if (host.includes("qq.com")) return resolveQQ(musicUrl);
  throw httpErr(400, "暂只支持 Apple Music / QQ Music 链接");
}

async function resolveApple(musicUrl) {
  const u = new URL(musicUrl);
  const cc = (u.pathname.match(/^\/([a-z]{2})\//) || [, "us"])[1];
  // Prefer the ?i= track id; else the trailing id in /song|album/<name>/<id>
  let id = u.searchParams.get("i");
  if (!id) {
    const m = u.pathname.match(/\/(?:song|album)\/[^/]+\/(\d+)/);
    if (m) id = m[1];
  }
  if (!id) throw httpErr(400, "无法从 Apple 链接解析 ID");

  const api = `https://itunes.apple.com/lookup?id=${id}&country=${cc}`;
  const res = await fetch(api, { headers: { "User-Agent": "Mozilla/5.0" } });
  if (!res.ok) throw httpErr(502, "iTunes API 请求失败 " + res.status);
  const data = await res.json();
  const r = (data.results || [])[0];
  if (!r) throw httpErr(404, "Apple 未找到该曲目");

  const cover = (r.artworkUrl100 || r.artworkUrl60 || "").replace(/\/\d+x\d+bb\./, "/600x600bb.");
  return {
    title: r.trackName || r.collectionName || "",
    artist: r.artistName || "",
    cover,
    link: r.trackViewUrl || r.collectionViewUrl || musicUrl,
    source: "apple",
  };
}

async function resolveQQ(musicUrl) {
  // 1) Resolve any short link to find the songmid.
  let mid = extractQQMid(musicUrl);
  if (!mid) {
    const res = await fetch(musicUrl, {
      headers: { "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 15_0 like Mac OS X)" },
    });
    mid = extractQQMid(res.url);
    if (!mid) {
      const body = await res.text();
      const m = body.match(/songmid['"=:\s]+([0-9A-Za-z]+)/);
      if (m) mid = m[1];
    }
  }
  if (!mid) throw httpErr(404, "无法从 QQ 链接解析 songmid");

  // 2) Pull song details.
  const api = `https://c.y.qq.com/v8/fcg-bin/fcg_play_single_song.fcg?songmid=${mid}&platform=yqq&format=json`;
  const res = await fetch(api, {
    headers: { "User-Agent": "Mozilla/5.0", "Referer": "https://y.qq.com/" },
  });
  if (!res.ok) throw httpErr(502, "QQ API 请求失败 " + res.status);
  const data = await res.json();
  const r = (data.data || [])[0];
  if (!r) throw httpErr(404, "QQ 未找到该曲目");

  const albumMid = r.album && r.album.mid ? r.album.mid : "";
  const cover = albumMid
    ? `https://y.qq.com/music/photo_new/T002R800x800M000${albumMid}.jpg`
    : "";
  return {
    title: r.name || r.title || "",
    artist: (r.singer || []).map((s) => s.name).join(", "),
    cover,
    link: musicUrl,
    source: "qq",
  };
}

function extractQQMid(u) {
  if (!u) return "";
  try {
    const parsed = new URL(u);
    const q = parsed.searchParams.get("songmid");
    if (q) return q;
    const m = parsed.pathname.match(/songDetail\/([0-9A-Za-z]+)/);
    if (m) return m[1];
  } catch (e) { /* not a full URL */ }
  const m2 = String(u).match(/songmid=([0-9A-Za-z]+)/);
  return m2 ? m2[1] : "";
}

// ── GitHub data file I/O (generic over path) ────────────────
function ghUrl(cfg, path) {
  return `https://api.github.com/repos/${cfg.owner}/${cfg.repo}/contents/${path}`;
}

function ghHeaders(env) {
  return {
    "Authorization": "Bearer " + env.GITHUB_TOKEN,
    "Accept": "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "chenkai-music-admin",
  };
}

async function ghGet(cfg, env, path) {
  if (!env.GITHUB_TOKEN) throw httpErr(500, "服务端未设置 GITHUB_TOKEN");
  const res = await fetch(ghUrl(cfg, path) + "?ref=" + encodeURIComponent(cfg.branch), {
    headers: ghHeaders(env),
  });
  if (res.status === 404) return { data: {}, sha: null }; // file not created yet
  if (!res.ok) throw httpErr(502, "读取 GitHub 文件失败 " + res.status);
  const file = await res.json();
  let data;
  try { data = JSON.parse(b64decode(file.content)); }
  catch (e) { data = {}; }
  return { data, sha: file.sha };
}

async function ghPut(cfg, env, path, data, sha, message) {
  const body = {
    message,
    content: b64encode(JSON.stringify(data, null, 2) + "\n"),
    branch: cfg.branch,
  };
  if (sha) body.sha = sha; // omit to create a new file
  const res = await fetch(ghUrl(cfg, path), {
    method: "PUT",
    headers: { ...ghHeaders(env), "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const t = await res.text();
    throw httpErr(502, "提交 GitHub 失败 " + res.status + " " + t.slice(0, 160));
  }
  return res.json();
}

// ── GitHub raw-file / directory I/O (for content/tech/*.md) ─
async function ghGetText(cfg, env, path) {
  if (!env.GITHUB_TOKEN) throw httpErr(500, "服务端未设置 GITHUB_TOKEN");
  const res = await fetch(ghUrl(cfg, path) + "?ref=" + encodeURIComponent(cfg.branch), {
    headers: ghHeaders(env),
  });
  if (res.status === 404) return { text: null, sha: null }; // file not created yet
  if (!res.ok) throw httpErr(502, "读取 GitHub 文件失败 " + res.status);
  const file = await res.json();
  return { text: b64decode(file.content), sha: file.sha };
}

async function ghPutText(cfg, env, path, text, sha, message) {
  const body = { message, content: b64encode(text), branch: cfg.branch };
  if (sha) body.sha = sha; // omit to create a new file
  const res = await fetch(ghUrl(cfg, path), {
    method: "PUT",
    headers: { ...ghHeaders(env), "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const t = await res.text();
    throw httpErr(502, "提交 GitHub 失败 " + res.status + " " + t.slice(0, 160));
  }
  return res.json();
}


async function ghStat(cfg, env, path) {
  if (!env.GITHUB_TOKEN) throw httpErr(500, "服务端未设置 GITHUB_TOKEN");
  const res = await fetch(ghUrl(cfg, path) + "?ref=" + encodeURIComponent(cfg.branch), {
    headers: ghHeaders(env),
  });
  if (res.status === 404) return { exists: false, sha: null, size: 0 };
  if (!res.ok) throw httpErr(502, "读取 GitHub 文件失败 " + res.status);
  const file = await res.json();
  return { exists: true, sha: file.sha, size: file.size || 0 };
}

function b64FromBytes(buf) {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const chunk = 0x8000;
  let bin = "";
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

async function ghPutBinary(cfg, env, path, bytes, sha, message) {
  if (!env.GITHUB_TOKEN) throw httpErr(500, "服务端未设置 GITHUB_TOKEN");
  const body = { message, content: b64FromBytes(bytes), branch: cfg.branch };
  if (sha) body.sha = sha;
  const res = await fetch(ghUrl(cfg, path), {
    method: "PUT",
    headers: { ...ghHeaders(env), "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const t = await res.text();
    throw httpErr(502, "提交 GitHub 失败 " + res.status + " " + t.slice(0, 160));
  }
  return res.json();
}

function isPdfBytes(bytes, contentType) {
  if (!bytes || bytes.length < 5) return false;
  const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3], bytes[4]);
  if (magic !== "%PDF-") return false;
  const ct = String(contentType || "").split(";")[0].trim().toLowerCase();
  if (ct && ct !== "application/pdf" && ct !== "application/octet-stream") return false;
  return true;
}

function imageKind(bytes) {
  if (!bytes || bytes.length < 3) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return "png";
  if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return "webp";
  return null;
}

function isImageBytes(bytes, contentType) {
  const kind = imageKind(bytes);
  if (!kind) return false;
  const ct = String(contentType || "").split(";")[0].trim().toLowerCase();
  const allowed = {
    jpeg: ["image/jpeg", "image/jpg", "application/octet-stream"],
    png: ["image/png", "application/octet-stream"],
    webp: ["image/webp", "application/octet-stream"],
  };
  if (ct && allowed[kind].indexOf(ct) === -1) return false;
  return true;
}

const GPA_SCALE = 4.3;
const DEFAULT_GPA_STATUS = "in progress · grades posted so far";

function defaultGpa() {
  return {
    scale: 4.3,
    cumulative: 3.97,
    cumulative_credits: "111.5",
    remark: "First-year grades were lower and later years improved.",
    years: [
      { label: "Year 1", span: "2024–2025", gpa: 3.83, detail: "57 credits" },
      { label: "Year 2", span: "2025–2026", gpa: 4.11, detail: "46 credits" },
      { label: "Year 3", span: "2026–2027", gpa: 4.16, detail: "8.5 credits, 4 courses", in_progress: true, status: DEFAULT_GPA_STATUS },
    ],
  };
}

function gpaNum(val, lo, hi, label) {
  const n = Number(val);
  if (!isFinite(n)) throw httpErr(400, label + " must be a number");
  if (n < lo || n > hi) throw httpErr(400, label + " must be between " + lo + " and " + hi);
  return n;
}

function normalizeGpa(src) {
  if (!src || typeof src !== "object") throw httpErr(400, "body must be an object");
  const scale = gpaNum(src.scale == null ? GPA_SCALE : src.scale, 4.3, 4.3, "scale");
  const out = {
    scale: 4.3,
    cumulative: Math.round(gpaNum(src.cumulative, 0, scale, "cumulative GPA") * 100) / 100,
    cumulative_credits: String(src.cumulative_credits || "").trim(),
    remark: String(src.remark || "").replace(/\r\n/g, "\n").trim(),
    years: [],
  };
  if (!out.cumulative_credits) throw httpErr(400, "cumulative credits are required");
  if (!Array.isArray(src.years) || !src.years.length) throw httpErr(400, "at least one year is required");
  if (src.years.length > 8) throw httpErr(400, "too many years");
  src.years.forEach((raw, i) => {
    if (!raw || typeof raw !== "object") throw httpErr(400, "year " + (i + 1) + " must be an object");
    const inProgress = !!raw.in_progress;
    let status = String(raw.status || "").trim();
    if (inProgress && !status) status = DEFAULT_GPA_STATUS;
    const year = {
      label: String(raw.label || "").trim(),
      span: String(raw.span || "").trim(),
      gpa: Math.round(gpaNum(raw.gpa, 0, scale, "year GPA") * 100) / 100,
      detail: String(raw.detail || "").trim(),
    };
    if (!year.label || !year.span || !year.detail) {
      throw httpErr(400, "year " + (i + 1) + " needs a label, span, and credit detail");
    }
    if (inProgress) {
      year.in_progress = true;
      year.status = status;
    }
    out.years.push(year);
  });
  return out;
}


const ABOUT_SCALAR_KEYS = [
  "name_zh", "name_en", "email", "email_alt",
  "location_zh", "location_en", "portrait", "bio", "bio_en",
];
const ABOUT_EDU_KEYS = ["org", "detail", "when", "org_zh", "detail_zh", "when_zh"];

function aboutText(s) {
  return s == null ? "" : String(s);
}

function cleanAboutList(raw, keys) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const row = {};
    for (const k of keys) row[k] = aboutText(item[k]).trim();
    if (Object.values(row).some(Boolean)) out.push(row);
  }
  return out;
}

function formatAboutCitation(item) {
  if (!item || typeof item !== "object") return aboutText(item).trim();
  const direct = aboutText(item.citation).trim();
  if (direct) return direct;
  let title = aboutText(item.title).trim();
  const subtitle = aboutText(item.subtitle).trim();
  if (subtitle) title = title ? title + ": " + subtitle : subtitle;
  const author = aboutText(item.author).trim();
  const source = aboutText(item.source).trim();
  const when = aboutText(item.when).trim();
  const url = aboutText(item.url).trim();
  const note = aboutText(item.note).trim();
  const parts = [];
  if (author) parts.push(author + ",");
  if (title) parts.push("“" + title + ",”");
  const mid = [source, when].filter(Boolean).join(", ");
  if (mid) parts.push(mid + ".");
  let s = parts.join(" ");
  if (s && !s.endsWith(".")) s += ".";
  if (url) s += " [Online]. Available: " + url;
  if (note) s += " " + note.replace(/\.+$/, "") + ".";
  return s.replace(/\s+/g, " ").trim();
}

function cleanAboutCitations(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    let c = "";
    if (typeof item === "string") c = item.trim();
    else if (item && typeof item === "object") c = formatAboutCitation(item);
    else continue;
    if (c) out.push({ citation: c });
  }
  return out;
}

function normalizeAbout(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw httpErr(400, "body must be an object");
  }
  const src = payload.about && typeof payload.about === "object" && !Array.isArray(payload.about)
    ? payload.about
    : payload;
  if (!src || typeof src !== "object" || Array.isArray(src)) {
    throw httpErr(400, "about must be an object");
  }
  const about = {};
  for (const k of ABOUT_SCALAR_KEYS) {
    const v = aboutText(src[k]);
    about[k] = (k === "bio" || k === "bio_en") ? v.replace(/\r\n/g, "\n") : v.trim();
  }
  about.sample = !!src.sample;
  about.education = cleanAboutList(src.education, ABOUT_EDU_KEYS);
  about.projects = cleanAboutCitations(src.projects);
  about.papers = cleanAboutCitations(src.papers);
  return about;
}

async function ghDeleteFile(cfg, env, path, sha, message) {
  const res = await fetch(ghUrl(cfg, path), {
    method: "DELETE",
    headers: { ...ghHeaders(env), "Content-Type": "application/json" },
    body: JSON.stringify({ message, sha, branch: cfg.branch }),
  });
  if (!res.ok) {
    const t = await res.text();
    throw httpErr(502, "删除 GitHub 文件失败 " + res.status + " " + t.slice(0, 160));
  }
  return res.json();
}

async function ghListDir(cfg, env, path) {
  if (!env.GITHUB_TOKEN) throw httpErr(500, "服务端未设置 GITHUB_TOKEN");
  const res = await fetch(ghUrl(cfg, path) + "?ref=" + encodeURIComponent(cfg.branch), {
    headers: ghHeaders(env),
  });
  if (res.status === 404) return [];
  if (!res.ok) throw httpErr(502, "读取 GitHub 目录失败 " + res.status);
  const list = await res.json();
  return Array.isArray(list) ? list : [];
}

// ── tech notes (content/tech/*.md) ──────────────────────────
function validSlug(slug) {
  return /^[a-z0-9]+(-[a-z0-9]+)*$/.test(String(slug || "")) && slug !== "_index";
}

function yamlQuote(s) {
  return '"' + String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
}

function parseNote(raw, slug) {
  const m = String(raw || "").match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) return { slug, title: slug, date: "", draft: false, body: String(raw || "").trim() };
  const fm = {};
  m[1].split(/\r?\n/).forEach((line) => {
    const mm = line.match(/^(\w+):\s*(.*)$/);
    if (!mm) return;
    let val = mm[2].trim();
    if (/^".*"$/.test(val)) val = val.slice(1, -1).replace(/\\(["\\])/g, "$1");
    fm[mm[1]] = val;
  });
  return {
    slug,
    title: fm.title || slug,
    date: fm.date || "",
    draft: fm.draft === "true",
    body: m[2].replace(/^\n+/, "").trim(),
  };
}

function buildNote(n) {
  const title = String((n && n.title) || "").trim();
  const date = String((n && n.date) || "").trim() || new Date().toISOString().slice(0, 10);
  const draft = !!(n && n.draft);
  const body = String((n && n.body) || "").trim();
  return `---\ntitle: ${yamlQuote(title)}\ndate: ${date}\ndraft: ${draft}\n---\n\n${body}\n`;
}

function parseCategory(raw, slug) {
  const m = String(raw || "").match(/^---\r?\n([\s\S]*?)\r?\n---/);
  let title = slug;
  if (m) {
    const t = m[1].match(/^title:\s*(.*)$/m);
    if (t) {
      let val = t[1].trim();
      if (/^".*"$/.test(val)) val = val.slice(1, -1).replace(/\\(["\\])/g, "$1");
      title = val || slug;
    }
  }
  return { slug, title };
}

function buildCategory(title) {
  return `---\ntitle: ${yamlQuote(String(title || "").trim())}\n---\n`;
}

function categoryIndexPath(cfg, slug) {
  return `${cfg.techDir}/${slug}/_index.md`;
}

async function listCategories(cfg, env) {
  const entries = await ghListDir(cfg, env, cfg.techDir);
  const dirs = entries.filter((e) => e.type === "dir");
  const categories = await Promise.all(
    dirs.map(async (d) => {
      const { text } = await ghGetText(cfg, env, `${cfg.techDir}/${d.name}/_index.md`);
      return parseCategory(text, d.name);
    })
  );
  categories.sort((a, b) => a.title.localeCompare(b.title, "zh"));
  return categories;
}

async function createCategory(cfg, env, category) {
  const slug = String((category && category.slug) || "").trim().toLowerCase();
  if (!validSlug(slug)) throw httpErr(400, "路径只能包含小写字母、数字和连字符");
  const title = String((category && category.title) || "").trim();
  if (!title) throw httpErr(400, "分类名称不能为空");
  const path = categoryIndexPath(cfg, slug);
  const existing = await ghGetText(cfg, env, path);
  if (existing.sha) throw httpErr(400, "该分类已存在");
  const content = buildCategory(title);
  await ghPutText(cfg, env, path, content, null, "Add tech category: " + title);
  return { slug, title };
}

async function deleteCategory(cfg, env, slug) {
  if (!validSlug(slug)) throw httpErr(400, "非法路径");
  const entries = await ghListDir(cfg, env, `${cfg.techDir}/${slug}`);
  const hasNotes = entries.some((e) => e.type === "file" && /\.md$/.test(e.name) && e.name !== "_index.md");
  if (hasNotes) throw httpErr(400, "该分类下还有笔记，请先删除笔记再删除分类");
  const path = categoryIndexPath(cfg, slug);
  const existing = await ghGetText(cfg, env, path);
  if (!existing.sha) throw httpErr(404, "未找到该分类");
  await ghDeleteFile(cfg, env, path, existing.sha, "Remove tech category: " + slug);
}

function notePath(cfg, category, slug) {
  return `${cfg.techDir}/${category}/${slug}.md`;
}

async function listNotes(cfg, env, category) {
  if (!validSlug(category)) throw httpErr(400, "非法分类");
  const files = await ghListDir(cfg, env, `${cfg.techDir}/${category}`);
  const mdFiles = files.filter((f) => f.type === "file" && /\.md$/.test(f.name) && f.name !== "_index.md");
  const notes = await Promise.all(
    mdFiles.map(async (f) => {
      const slug = f.name.replace(/\.md$/, "");
      const { text } = await ghGetText(cfg, env, `${cfg.techDir}/${category}/${f.name}`);
      const n = parseNote(text, slug);
      return { slug: n.slug, title: n.title, date: n.date, draft: n.draft };
    })
  );
  notes.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  return notes;
}

async function getNote(cfg, env, category, slug) {
  if (!validSlug(category) || !validSlug(slug)) throw httpErr(400, "非法路径");
  const { text } = await ghGetText(cfg, env, notePath(cfg, category, slug));
  if (text == null) throw httpErr(404, "未找到该篇文章");
  return parseNote(text, slug);
}

async function createNote(cfg, env, category, note) {
  if (!validSlug(category)) throw httpErr(400, "请先选择或创建一个分类");
  const slug = String(note.slug || "").trim().toLowerCase();
  if (!validSlug(slug)) throw httpErr(400, "路径只能包含小写字母、数字和连字符");
  if (!String(note.title || "").trim()) throw httpErr(400, "标题不能为空");
  const catIndex = await ghGetText(cfg, env, categoryIndexPath(cfg, category));
  if (!catIndex.sha) throw httpErr(400, "分类不存在");
  const path = notePath(cfg, category, slug);
  const existing = await ghGetText(cfg, env, path);
  if (existing.sha) throw httpErr(400, "该路径已存在，换一个 slug");
  const content = buildNote(note);
  await ghPutText(cfg, env, path, content, null, "Add tech note: " + category + "/" + note.title);
  return parseNote(content, slug);
}

async function updateNote(cfg, env, category, slug, note) {
  if (!validSlug(category) || !validSlug(slug)) throw httpErr(400, "非法路径");
  if (!String(note.title || "").trim()) throw httpErr(400, "标题不能为空");
  const path = notePath(cfg, category, slug);
  const existing = await ghGetText(cfg, env, path);
  if (!existing.sha) throw httpErr(404, "未找到该篇文章");
  const content = buildNote(note);
  await ghPutText(cfg, env, path, content, existing.sha, "Update tech note: " + category + "/" + note.title);
  return parseNote(content, slug);
}

async function deleteNote(cfg, env, category, slug) {
  if (!validSlug(category) || !validSlug(slug)) throw httpErr(400, "非法路径");
  const path = notePath(cfg, category, slug);
  const existing = await ghGetText(cfg, env, path);
  if (!existing.sha) throw httpErr(404, "未找到该篇文章");
  await ghDeleteFile(cfg, env, path, existing.sha, "Remove tech note: " + category + "/" + slug);
}

// ── unicode-safe base64 ─────────────────────────────────────
function b64encode(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin);
}
function b64decode(b64) {
  const bin = atob(String(b64).replace(/\s/g, ""));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

// ── visits (Workers KV, not GitHub) ─────────────────────────
const VISITS_KEY = "visits";
const MAX_VISITS = 2000;

function skipVisitPath(path) {
  const bare = String(path || "/").replace(/\/+$/, "") || "/";
  return bare === "/admin" || bare === "/write" || bare.startsWith("/admin/") || bare.startsWith("/write/");
}

function normalizeVisitPath(raw) {
  let path = typeof raw === "string" ? raw.trim() : "";
  if (!path.startsWith("/")) path = "/" + path;
  path = path.split("?")[0].split("#")[0];
  path = path.replace(/[\u0000-\u001f\u007f]/g, "");
  if (path.length > 200) path = path.slice(0, 200);
  return path || "/";
}

function nowIsoShanghai() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(new Date());
  const get = (t) => (parts.find((p) => p.type === t) || {}).value || "";
  return get("year") + "-" + get("month") + "-" + get("day") + "T" + get("hour") + ":" + get("minute") + ":" + get("second") + "+08:00";
}

async function loadVisits(env) {
  const raw = await env.VISITS.get(VISITS_KEY);
  if (!raw) return [];
  try {
    const data = JSON.parse(raw);
    return Array.isArray(data.visits) ? data.visits : [];
  } catch {
    return [];
  }
}

async function recordVisit(env, event) {
  const visits = await loadVisits(env);
  visits.push(event);
  if (visits.length > MAX_VISITS) visits.splice(0, visits.length - MAX_VISITS);
  await env.VISITS.put(VISITS_KEY, JSON.stringify({ visits }));
}

async function visitsPayload(env) {
  const visits = await loadVisits(env);
  const by = {};
  for (const ev of visits) {
    if (!ev || typeof ev !== "object") continue;
    const ip = String(ev.ip || "").trim() || "(unknown)";
    const at = String(ev.at || "");
    const row = by[ip] || (by[ip] = { ip, count: 0, first: at, last: at });
    row.count += 1;
    if (at && (!row.first || at < row.first)) row.first = at;
    if (at && (!row.last || at > row.last)) row.last = at;
  }
  const by_ip = Object.values(by).sort((a, b) => b.count - a.count || (a.ip < b.ip ? -1 : a.ip > b.ip ? 1 : 0));
  const recent = visits.filter((ev) => ev && typeof ev === "object").slice(-100).reverse();
  return { ok: true, source: "worker", total: visits.length, by_ip, recent };
}

