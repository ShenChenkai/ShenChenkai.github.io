(function () {
  const $ = (id) => document.getElementById(id);
  const tabs = Array.from(document.querySelectorAll(".admin-tabs [data-tab]"));
  const panes = Array.from(document.querySelectorAll(".admin-pane[data-pane]"));

  function showTab(id, push) {
    const known = panes.some((p) => p.dataset.pane === id);
    if (!known) id = "about";
    tabs.forEach((t) => t.setAttribute("aria-selected", t.dataset.tab === id ? "true" : "false"));
    panes.forEach((p) => { p.hidden = p.dataset.pane !== id; });
    if (push) history.replaceState(null, "", "#" + id);
    if (id === "visits" && window.AdminVisits && typeof window.AdminVisits.load === "function") {
      window.AdminVisits.load();
    }
    if (id === "docs" && window.AdminDocs && typeof window.AdminDocs.load === "function") {
      window.AdminDocs.load();
    }
    if (id === "notes" && window.AdminNotes && typeof window.AdminNotes.load === "function") {
      window.AdminNotes.load();
    }
  }

  tabs.forEach((t) => t.addEventListener("click", () => showTab(t.dataset.tab, true)));
  document.querySelectorAll("[data-open-tab]").forEach((el) => {
    el.addEventListener("click", () => showTab(el.dataset.openTab, true));
  });

  showTab((location.hash || "").replace(/^#/, ""), false);
  window.addEventListener("hashchange", () => {
    showTab((location.hash || "").replace(/^#/, ""), false);
  });

  const albumBody = $("album-body");
  const albumToggle = $("btn-album-toggle");
  const albumFilter = $("album-filter");

  function setAlbumOpen(open) {
    if (!albumBody || !albumToggle) return;
    albumBody.hidden = !open;
    albumToggle.textContent = open ? "收起" : "展开";
    albumToggle.setAttribute("aria-expanded", open ? "true" : "false");
    if (albumFilter) albumFilter.hidden = !open;
  }

  function filterAlbums() {
    const q = ((albumFilter && albumFilter.value) || "").trim().toLowerCase();
    document.querySelectorAll("#album-list .admin-list-item").forEach((li) => {
      const text = (li.querySelector("span")?.textContent || "").toLowerCase();
      li.hidden = !!(q && !text.includes(q));
    });
  }

  setAlbumOpen(false);
  if (albumToggle) albumToggle.addEventListener("click", () => setAlbumOpen(albumBody.hidden));
  if (albumFilter) albumFilter.addEventListener("input", filterAlbums);

  window.AdminUI = {
    showTab,
    setAlbumOpen,
    setAlbumCount(n) {
      const el = $("album-count");
      if (el) el.textContent = n ? "（" + n + "）" : "";
    },
    enterApp() {
      document.body.classList.remove("is-admin-login");
      const login = $("admin-login");
      const app = $("admin-app");
      if (login) login.hidden = true;
      if (app) app.hidden = false;
      if (window.AdminAbout && typeof window.AdminAbout.connect === "function") {
        window.AdminAbout.connect();
      }
      if (window.AdminPortrait && typeof window.AdminPortrait.load === "function") {
        window.AdminPortrait.load();
      }
    },
    leaveApp() {
      document.body.classList.add("is-admin-login");
      const login = $("admin-login");
      const app = $("admin-app");
      if (login) login.hidden = false;
      if (app) app.hidden = true;
      const err = $("login-error");
      if (err) { err.hidden = true; err.textContent = ""; }
    },
  };
})();

(function () {
  const $ = (id) => document.getElementById(id);
  const logEl = $("admin-log");
  const URL_KEY = "music_worker_url";
  const PWD_KEY = "music_admin_pwd";
  const USER_KEY = "music_admin_user";
  const DEFAULT_WORKER = "https://music-admin.shenck.workers.dev";

  function notice(msg, kind) {
    const el = $("admin-notice");
    if (!el) return;
    if (!msg) { el.hidden = true; el.textContent = ""; return; }
    el.textContent = msg;
    el.hidden = false;
    el.style.color = kind === "error" ? "#b42318" : "var(--muted)";
  }

  function log(msg, kind) {
    if (logEl) {
      const t = new Date().toLocaleTimeString();
      logEl.textContent += "[" + t + "] " + (kind ? kind.toUpperCase() + ": " : "") + msg + "\n";
      logEl.scrollTop = logEl.scrollHeight;
    }
    if (kind === "error") notice(msg, "error");
  }

  function workerUrl() { return ($("worker-url").value || "").trim().replace(/\/+$/, ""); }
  function password() { return ($("admin-pwd").value || "").trim(); }
  function username() { return ($("admin-user").value || "").trim(); }
  function rememberOn() { const box = $("admin-remember"); return !box || box.checked; }

  function showLoginError(msg) {
    const err = $("login-error");
    if (!err) return;
    err.textContent = msg || "登录失败。";
    err.hidden = false;
  }

  (function restore() {
    if ($("worker-url")) $("worker-url").value = localStorage.getItem(URL_KEY) || DEFAULT_WORKER;
    if ($("admin-user")) $("admin-user").value = localStorage.getItem(USER_KEY) || "";
    const p = sessionStorage.getItem(PWD_KEY);
    if (p && $("admin-pwd")) $("admin-pwd").value = p;
  })();

  async function api(path, method, payload) {
    const base = workerUrl();
    if (!base) throw new Error("请先填写 Worker 地址");
    const res = await fetch(base + path, {
      method: method || "GET",
      headers: {
        "Authorization": "Bearer " + password(),
        "Content-Type": "application/json",
      },
      body: payload ? JSON.stringify(payload) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || ("HTTP " + res.status));
    return data;
  }

  async function connect(event) {
    if (event && event.preventDefault) event.preventDefault();
    const err = $("login-error");
    if (err) { err.hidden = true; err.textContent = ""; }
    if (!username()) { showLoginError("请输入用户名。"); return; }
    if (!password()) { showLoginError("请输入密码。"); return; }
    const btn = $("btn-connect");
    try {
      if (btn) btn.disabled = true;
      await api("/api/login", "POST", {});
      localStorage.setItem(URL_KEY, workerUrl());
      localStorage.setItem(USER_KEY, username());
      if (rememberOn()) sessionStorage.setItem(PWD_KEY, password());
      else sessionStorage.removeItem(PWD_KEY);
      if ($("conn-status")) {
        $("conn-status").textContent = "已登录";
        $("conn-status").classList.add("ok");
      }
      if (window.AdminUI) window.AdminUI.enterApp();
      notice("");
      log("登录成功。");
      reload();
      reloadThoughts();
      reloadPhotos();
      reloadGuestbook();
      if (window.AdminVisits && typeof window.AdminVisits.load === "function") {
        window.AdminVisits.load();
      }
    } catch (e) {
      showLoginError(e.message || "登录失败。");
      log(e.message, "error");
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function logout() {
    sessionStorage.removeItem(PWD_KEY);
    if ($("admin-pwd")) $("admin-pwd").value = "";
    if ($("conn-status")) {
      $("conn-status").textContent = "未连接";
      $("conn-status").classList.remove("ok");
    }
    if (window.AdminUI) window.AdminUI.leaveApp();
  }

  async function resolve() {
    const url = ($("f-url").value || "").trim();
    if (!url) { log("请粘贴音乐链接。", "error"); return; }
    try {
      log("识别中：" + url);
      const { album } = await api("/api/resolve", "POST", { url });
      $("f-title").value = album.title || "";
      $("f-artist").value = album.artist || "";
      $("f-cover").value = album.cover || "";
      $("f-link").value = album.link || url;
      updateCover();
      log("识别成功：" + album.title + " — " + album.artist + "（" + (album.source || "?") + "）");
    } catch (e) {
      log("识别失败：" + e.message, "error");
    }
  }

  function updateCover() {
    const c = ($("f-cover").value || "").trim();
    const box = $("cover-preview");
    if (c) { box.style.backgroundImage = "url('" + c.replace(/'/g, "\\'") + "')"; box.classList.add("has-img"); }
    else { box.style.backgroundImage = ""; box.classList.remove("has-img"); }
  }

  async function addAlbum() {
    const album = {
      title: ($("f-title").value || "").trim(),
      artist: ($("f-artist").value || "").trim(),
      cover: ($("f-cover").value || "").trim(),
      link: ($("f-link").value || "").trim() || "#",
    };
    if (!album.title) { log("标题必填。", "error"); return; }
    try {
      log("提交中：" + album.title);
      const { albums } = await api("/api/albums", "POST", { album });
      log("已添加，大约 1 分钟后上线。");
      ["f-url", "f-title", "f-artist", "f-cover", "f-link"].forEach((id) => ($(id).value = ""));
      updateCover();
      renderList(albums);
      if (window.AdminUI) window.AdminUI.setAlbumOpen(true);
    } catch (e) {
      log("添加失败：" + e.message, "error");
    }
  }

  async function reload() {
    try {
      const { albums } = await api("/api/albums", "GET");
      renderList(albums);
      log("已加载 " + albums.length + " 张专辑。");
    } catch (e) {
      log("加载失败：" + e.message, "error");
    }
  }

  async function deleteAlbum(index, title) {
    if (!confirm("删除「" + title + "」？")) return;
    try {
      const { albums } = await api("/api/albums", "DELETE", { index });
      log("已删除：" + title);
      renderList(albums);
    } catch (e) {
      log("删除失败：" + e.message, "error");
    }
  }

  function renderList(albums) {
    const list = $("album-list");
    list.innerHTML = "";
    if (window.AdminUI) window.AdminUI.setAlbumCount(albums ? albums.length : 0);
    const filter = $("album-filter");
    if (filter) filter.value = "";
    if (!albums || !albums.length) { list.innerHTML = '<li class="admin-muted">还没有专辑。</li>'; return; }
    albums.forEach((a, i) => {
      const li = document.createElement("li");
      li.className = "admin-list-item";
      const meta = document.createElement("span");
      meta.textContent = a.title + (a.artist ? " — " + a.artist : "");
      const del = document.createElement("button");
      del.className = "admin-btn-ghost admin-btn-small";
      del.type = "button";
      del.textContent = "删除";
      del.addEventListener("click", () => deleteAlbum(i, a.title));
      li.appendChild(meta);
      li.appendChild(del);
      list.appendChild(li);
    });
  }


  const MAX_PICS = 9;
  const PIC_EDGE = 1600;
  const thoughtPics = [];
  const photoPics = [];
  let thoughtUploading = 0;
  let photoUploading = 0;

  function compressImage(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        const scale = Math.min(1, PIC_EDGE / Math.max(img.naturalWidth, img.naturalHeight));
        const w = Math.max(1, Math.round(img.naturalWidth * scale));
        const h = Math.max(1, Math.round(img.naturalHeight * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        canvas.getContext("2d").drawImage(img, 0, 0, w, h);
        canvas.toBlob(
          (blob) => (blob ? resolve(blob) : reject(new Error("压缩失败"))),
          "image/jpeg",
          0.85,
        );
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error("图片读取失败"));
      };
      img.src = url;
    });
  }

  async function uploadImage(path, blob) {
    const res = await fetch(workerUrl() + path, {
      method: "POST",
      headers: {
        "Authorization": "Bearer " + password(),
        "Content-Type": blob.type || "image/jpeg",
      },
      body: blob,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || ("HTTP " + res.status));
    return data.url;
  }

  function renderPicRow(rowId, list, onChange) {
    const row = $(rowId);
    if (!row) return;
    row.innerHTML = "";
    list.forEach((p, i) => {
      const tile = document.createElement("span");
      tile.className = "write-pic";
      const img = document.createElement("img");
      img.src = p.url;
      img.alt = "";
      img.loading = "lazy";
      const del = document.createElement("button");
      del.type = "button";
      del.className = "write-pic-del";
      del.textContent = "×";
      del.setAttribute("aria-label", "删除这张图片");
      del.addEventListener("click", () => {
        list.splice(i, 1);
        renderPicRow(rowId, list, onChange);
        if (onChange) onChange();
      });
      tile.append(img, del);
      row.appendChild(tile);
    });
  }

  function setThoughtUploadUI() {
    const btn = $("btn-th-pics");
    const add = $("btn-th-add");
    if (btn) {
      btn.disabled = thoughtUploading > 0;
      btn.textContent = thoughtUploading > 0 ? "上传中 " + thoughtUploading : "＋ 添加图片";
      btn.hidden = thoughtPics.length >= MAX_PICS;
    }
    if (add) add.disabled = thoughtUploading > 0;
  }

  function setPhotoUploadUI() {
    const btn = $("btn-ph-pics");
    const add = $("btn-ph-add");
    if (btn) {
      btn.disabled = photoUploading > 0;
      btn.textContent = photoUploading > 0 ? "上传中 " + photoUploading : "＋ 添加图片";
      btn.hidden = photoPics.length >= MAX_PICS;
    }
    if (add) add.disabled = photoUploading > 0;
  }

  async function handlePicFiles(files, list, endpoint, setUI, rowId) {
    const chosen = Array.from(files || []).filter((f) => f.type.startsWith("image/"));
    if (!chosen.length) return;
    const room = MAX_PICS - list.length;
    if (room <= 0) {
      log("最多带 9 张图片。", "error");
      return;
    }
    const take = chosen.slice(0, room);
    if (endpoint === "/api/thought-upload") thoughtUploading = take.length;
    else photoUploading = take.length;
    setUI();
    for (const file of take) {
      try {
        const blob = await compressImage(file);
        list.push({ url: await uploadImage(endpoint, blob) });
      } catch (e) {
        log("有一张图片没传上去：" + e.message, "error");
      } finally {
        if (endpoint === "/api/thought-upload") thoughtUploading -= 1;
        else photoUploading -= 1;
        setUI();
        renderPicRow(rowId, list, setUI);
      }
    }
  }

  async function fetchTweetText() {
    const xUrl = ($("th-xurl").value || "").trim();
    if (!xUrl) { log("请先粘贴 X 链接。", "error"); return; }
    try {
      log("抓取 X 正文：" + xUrl);
      const r = await api("/api/x-fetch", "POST", { url: xUrl });
      if (r.text) $("th-body").value = r.text;
      $("th-xurl").value = r.xUrl || xUrl;
      const reply = r.replies && r.replies.length ? "，回复 " + r.replies.length + " 条" : "（回复未获取到）";
      log("抓取成功" + (r.author ? "（@" + r.author + "）" : "") + reply + "。");
    } catch (e) {
      log("抓取失败：" + e.message, "error");
    }
  }

  async function addThought() {
    if (thoughtUploading > 0) {
      log("图片还在上传，等一下。", "error");
      return;
    }
    const title = ($("th-title").value || "").trim();
    const xUrl = ($("th-xurl").value || "").trim();
    const post = {
      // Worker still stores title only when type is "long"; this is not shown in the UI.
      type: title ? "long" : "short",
      title,
      body: ($("th-body").value || "").trim(),
      images: thoughtPics.map((p) => p.url),
      source: xUrl ? "x" : "admin",
      xUrl,
    };
    if (!post.body) { log("正文必填。", "error"); return; }
    try {
      log("发布想法…");
      const { posts } = await api("/api/thoughts", "POST", { post });
      log("已发布，大约 1 分钟后上线。不会出现在相册里。");
      ["th-title", "th-body", "th-xurl"].forEach((id) => ($(id).value = ""));
      thoughtPics.length = 0;
      renderPicRow("th-pics", thoughtPics, setThoughtUploadUI);
      setThoughtUploadUI();
      renderThoughts(posts);
    } catch (e) {
      log("发布失败：" + e.message, "error");
    }
  }

  async function reloadThoughts() {
    try {
      const { posts } = await api("/api/thoughts", "GET");
      renderThoughts(posts);
      log("已加载 " + posts.length + " 条想法。");
    } catch (e) {
      log("加载想法失败：" + e.message, "error");
    }
  }

  async function deleteThought(id, label) {
    if (!confirm("删除「" + label + "」？")) return;
    try {
      const { posts } = await api("/api/thoughts", "DELETE", { id });
      log("已删除想法。");
      renderThoughts(posts);
    } catch (e) {
      log("删除失败：" + e.message, "error");
    }
  }

  function renderThoughts(posts) {
    const list = $("thought-list");
    list.innerHTML = "";
    if (!posts || !posts.length) { list.innerHTML = '<li class="admin-muted">还没有想法。</li>'; return; }
    posts.forEach((p) => {
      const li = document.createElement("li");
      li.className = "admin-list-item";
      const date = (p.date || "").slice(0, 10);
      const snippet = p.title || (p.body || "").replace(/\s+/g, " ").slice(0, 40);
      const picTag = (p.images && p.images.length) ? "  🖼" + p.images.length : "";
      const meta = document.createElement("span");
      meta.textContent = snippet + picTag + (p.source === "x" ? " · X" : "") + "  " + date;
      const del = document.createElement("button");
      del.className = "admin-btn-ghost admin-btn-small";
      del.type = "button";
      del.textContent = "删除";
      del.addEventListener("click", () => deleteThought(p.id, snippet));
      li.appendChild(meta);
      li.appendChild(del);
      list.appendChild(li);
    });
  }

  async function addPhotoPost() {
    if (photoUploading > 0) {
      log("图片还在上传，等一下。", "error");
      return;
    }
    const text = (($("ph-text") && $("ph-text").value) || "").trim();
    const images = photoPics.map((p) => p.url);
    if (!text && images.length === 0) {
      log("文字和照片至少要有一样。", "error");
      return;
    }
    const btn = $("btn-ph-add");
    try {
      if (btn) btn.disabled = true;
      log("发布到相册…");
      const { posts } = await api("/api/life", "POST", { post: { text, images } });
      log("已发布到相册，大约 1 分钟后上线。不会出现在想法里。");
      if ($("ph-text")) $("ph-text").value = "";
      photoPics.length = 0;
      renderPicRow("ph-pics", photoPics, setPhotoUploadUI);
      setPhotoUploadUI();
      renderPhotos(posts);
    } catch (e) {
      log("发布相册失败：" + e.message, "error");
    } finally {
      if (btn) btn.disabled = false;
      setPhotoUploadUI();
    }
  }

  async function reloadPhotos() {
    try {
      const { posts } = await api("/api/life", "GET");
      renderPhotos(posts);
      log("已加载 " + posts.length + " 组相册。");
    } catch (e) {
      log("加载相册失败：" + e.message, "error");
    }
  }

  async function deletePhotoPost(id, label) {
    if (!confirm("从相册删除「" + label + "」？这不会改想法。")) return;
    try {
      const { posts } = await api("/api/life", "DELETE", { id });
      log("已从相册删除。");
      renderPhotos(posts);
    } catch (e) {
      log("删除失败：" + e.message, "error");
    }
  }

  function shanghaiDate(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return (iso || "").slice(0, 10);
    return new Date(d.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  }

  function renderPhotos(posts) {
    const list = $("photo-list");
    if (!list) return;
    list.innerHTML = "";
    if (!posts || !posts.length) {
      list.innerHTML = '<li class="admin-muted">还没有照片。</li>';
      return;
    }
    posts.forEach((p) => {
      const li = document.createElement("li");
      li.className = "admin-list-item";
      const date = shanghaiDate(p.date);
      const n = (p.images && p.images.length) ? p.images.length : 0;
      const snippet = (p.text || "").replace(/\s+/g, " ").slice(0, 40) || "（无说明）";
      const meta = document.createElement("span");
      meta.textContent = snippet + (n ? "  🖼" + n : "") + "  " + date;
      const del = document.createElement("button");
      del.className = "admin-btn-ghost admin-btn-small";
      del.type = "button";
      del.textContent = "删除";
      del.addEventListener("click", () => deletePhotoPost(p.id, snippet));
      li.appendChild(meta);
      li.appendChild(del);
      list.appendChild(li);
    });
  }

  async function reloadGuestbook() {
    try {
      const { messages } = await api("/api/guestbook", "GET");
      renderGuestbook(messages);
      log("已加载 " + messages.length + " 条留言。");
    } catch (e) {
      log("加载留言失败：" + e.message, "error");
    }
  }

  async function deleteGuestbookEntry(id, label) {
    if (!confirm("删除留言「" + label + "」？")) return;
    try {
      const { messages } = await api("/api/guestbook", "DELETE", { id });
      renderGuestbook(messages);
      log("已删除留言，约 1 分钟后从页面上消失。");
    } catch (e) {
      log("删除失败：" + e.message, "error");
    }
  }

  function renderGuestbook(messages) {
    const list = $("gb-list");
    list.innerHTML = "";
    if (!messages || !messages.length) { list.innerHTML = '<li class="admin-muted">还没有留言。</li>'; return; }
    messages.forEach((m) => {
      const li = document.createElement("li");
      li.className = "admin-list-item";
      const date = (m.at || "").slice(0, 16).replace("T", " ");
      const snippet = (m.body || "").replace(/\s+/g, " ").slice(0, 30);
      const meta = document.createElement("span");
      meta.textContent = (m.name || "匿名") + "：" + snippet + "  " + date;
      const del = document.createElement("button");
      del.className = "admin-btn-ghost admin-btn-small";
      del.type = "button";
      del.textContent = "删除";
      del.addEventListener("click", () => deleteGuestbookEntry(m.id, snippet));
      li.appendChild(meta);
      li.appendChild(del);
      list.appendChild(li);
    });
  }

  if ($("login-form")) $("login-form").addEventListener("submit", connect);
  else if ($("btn-connect")) $("btn-connect").addEventListener("click", connect);
  if ($("btn-logout")) $("btn-logout").addEventListener("click", logout);
  if (sessionStorage.getItem(PWD_KEY) && password() && username()) {
    connect();
  }
  $("btn-resolve").addEventListener("click", resolve);
  $("btn-add").addEventListener("click", addAlbum);
  $("btn-reload").addEventListener("click", reload);
  $("f-cover").addEventListener("input", updateCover);
  $("btn-th-fetch").addEventListener("click", fetchTweetText);
  $("btn-th-add").addEventListener("click", addThought);
  $("btn-th-reload").addEventListener("click", reloadThoughts);
  if ($("btn-th-pics")) $("btn-th-pics").addEventListener("click", () => $("th-pics-input").click());
  if ($("th-pics-input")) {
    $("th-pics-input").addEventListener("change", () => {
      handlePicFiles($("th-pics-input").files, thoughtPics, "/api/thought-upload", setThoughtUploadUI, "th-pics");
      $("th-pics-input").value = "";
    });
  }
  if ($("btn-ph-pics")) $("btn-ph-pics").addEventListener("click", () => $("ph-pics-input").click());
  if ($("ph-pics-input")) {
    $("ph-pics-input").addEventListener("change", () => {
      handlePicFiles($("ph-pics-input").files, photoPics, "/api/life-upload", setPhotoUploadUI, "ph-pics");
      $("ph-pics-input").value = "";
    });
  }
  if ($("btn-ph-add")) $("btn-ph-add").addEventListener("click", addPhotoPost);
  if ($("btn-ph-reload")) $("btn-ph-reload").addEventListener("click", reloadPhotos);
  $("btn-gb-reload").addEventListener("click", reloadGuestbook);
})();


(function () {
  const $ = (id) => document.getElementById(id);
  const LOCAL = "http://127.0.0.1:1316";
  const DEFAULT_WORKER = "https://music-admin.shenck.workers.dev";
  const EDU_FIELDS = ["org_zh", "org", "detail_zh", "detail", "when_zh", "when"];
  const LINE_FIELDS = ["citation"];
  const LABELS = {
    org_zh: "学校 / 机构（中文）",
    org: "学校 / 机构（英文）",
    detail_zh: "说明（学院、学位等）（中文）",
    detail: "说明（学院、学位等）（英文）",
    when_zh: "时间（中文）",
    when: "时间（英文）",
  };
  const KINDS = {
    edu: { fields: EDU_FIELDS, label: "经历", box: "about-edu" },
    project: { fields: LINE_FIELDS, label: "项目", box: "about-projects" },
    paper: { fields: LINE_FIELDS, label: "论文", box: "about-papers" },
  };

  function log(msg, kind) {
    const logEl = $("admin-log");
    if (!logEl) return;
    const t = new Date().toLocaleTimeString();
    logEl.textContent += "[" + t + "] " + (kind ? kind.toUpperCase() + ": " : "") + msg + "\n";
    logEl.scrollTop = logEl.scrollHeight;
  }

  function isLocalPreview() {
    const host = location.hostname;
    return host === "127.0.0.1" || host === "localhost";
  }

  function aboutBase() {
    if (isLocalPreview()) return LOCAL;
    const el = $("worker-url");
    return ((el && el.value) || DEFAULT_WORKER).replace(/\/+$/, "");
  }

  function aboutPassword() {
    const el = $("admin-pwd");
    let pwd = (el && el.value) || "";
    if (!pwd) {
      try { pwd = sessionStorage.getItem("music_admin_pwd") || ""; } catch (e) { pwd = ""; }
    }
    return pwd;
  }

  function aboutHeaders(extra) {
    const headers = Object.assign({ "Accept": "application/json" }, extra || {});
    if (!isLocalPreview()) {
      const pwd = aboutPassword();
      if (pwd) headers.Authorization = "Bearer " + pwd;
    }
    return headers;
  }

  function setStatus(text, ok) {
    const el = $("about-status");
    if (!el) return;
    el.textContent = text || "";
    el.classList.toggle("ok", !!ok);
    const quiet = !text || text === "检测中…" || text === "已连接本机预览" || text === "已加载主页字段";
    el.hidden = quiet;
  }

  function setOfflineMessage(text) {
    const el = $("about-offline") && $("about-offline").querySelector(".admin-offline-msg");
    if (el) el.textContent = text;
  }

  async function aboutApi(path, method, payload) {
    const headers = aboutHeaders(payload ? { "Content-Type": "application/json" } : undefined);
    const res = await fetch(aboutBase() + path, {
      method: method || "GET",
      headers: headers,
      body: payload ? JSON.stringify(payload) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || ("HTTP " + res.status));
    return data;
  }

  function relabel(box, kind) {
    const meta = KINDS[kind];
    Array.from(box.children).forEach((item, i) => {
      const title = item.querySelector(".admin-repeat-head strong, .admin-line-index");
      if (title) title.textContent = meta.label + " " + (i + 1);
    });
  }

  function closeLineMenus(except) {
    document.querySelectorAll(".admin-line-menu").forEach((m) => {
      if (m !== except) {
        m.hidden = true;
        m.classList.remove("is-sorting");
        const btn = m.closest(".admin-repeat-item")?.querySelector(".admin-line-more");
        if (btn) btn.setAttribute("aria-expanded", "false");
      }
    });
  }

  function formatCitation(row) {
    if (!row) return "";
    if ((row.citation || "").trim()) return row.citation.trim();
    const title = [row.title, row.subtitle].filter((s) => (s || "").trim()).map((s) => s.trim()).join(": ");
    const parts = [];
    if ((row.author || "").trim()) parts.push(row.author.trim() + ",");
    if (title) parts.push("“" + title + ",”");
    const mid = [row.source, row.when].map((s) => (s || "").trim()).filter(Boolean).join(", ");
    if (mid) parts.push(mid + ".");
    let s = parts.join(" ");
    if (s && !s.endsWith(".")) s += ".";
    if ((row.url || "").trim()) s += " [Online]. Available: " + row.url.trim();
    if ((row.note || "").trim()) s += " " + row.note.trim().replace(/\.+$/, "") + ".";
    return s.replace(/\s+/g, " ").trim();
  }

  const ICO = {
    edit: '<svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M11.7 2.3a1 1 0 0 1 1.4 0l.6.6a1 1 0 0 1 0 1.4L6.4 11.6 3 12.7l1.1-3.4 7.6-7zM3 13.5h10v1H3z"/></svg>',
    sort: '<svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 1.5 11.5 6h-7L8 1.5zm0 13L4.5 10h7L8 14.5z"/></svg>',
    del: '<svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M6 2h4l.5 1H14v1.5H2V3h3.5L6 2zm1 4v6H6V6h1zm3 0v6H9V6h1zM3.5 5.5h9l-.7 8.2A1.5 1.5 0 0 1 10.3 15H5.7a1.5 1.5 0 0 1-1.5-1.3L3.5 5.5z"/></svg>',
    up: '<svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 3 3.5 8.5h3V13h3V8.5h3z"/></svg>',
    down: '<svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 13 12.5 7.5h-3V3H6.5v4.5h-3z"/></svg>',
  };

  function setLineText(wrap, value) {
    const text = wrap.querySelector(".admin-line-text");
    const hidden = wrap.querySelector('[data-field="citation"]');
    const area = wrap.querySelector(".admin-line-editor textarea");
    if (hidden) hidden.value = value;
    if (area && area !== document.activeElement) area.value = value;
    if (text) {
      text.textContent = value || "尚未填写";
      text.classList.toggle("is-empty", !value);
    }
  }

  function setLineEditing(wrap, on) {
    wrap.classList.toggle("is-editing", !!on);
    const area = wrap.querySelector(".admin-line-editor textarea");
    if (on && area) {
      area.value = wrap.querySelector('[data-field="citation"]')?.value || "";
      area.focus();
      area.setSelectionRange(area.value.length, area.value.length);
    }
  }

  function moveLine(wrap, dir) {
    const sib = dir < 0 ? wrap.previousElementSibling : wrap.nextElementSibling;
    if (!sib) return;
    if (dir < 0) wrap.parentElement.insertBefore(wrap, sib);
    else wrap.parentElement.insertBefore(sib, wrap);
    relabel(wrap.parentElement, wrap.dataset.kind);
  }

  function addLineItem(kind, data, startEditing) {
    const meta = KINDS[kind];
    const box = $(meta.box);
    const wrap = document.createElement("div");
    wrap.className = "admin-repeat-item is-line";
    wrap.dataset.kind = kind;

    const hidden = document.createElement("input");
    hidden.type = "hidden";
    hidden.dataset.field = "citation";
    hidden.value = formatCitation(data);

    const line = document.createElement("div");
    line.className = "admin-line";

    const index = document.createElement("span");
    index.className = "admin-line-index";

    const text = document.createElement("p");
    text.className = "admin-line-text";

    const more = document.createElement("button");
    more.type = "button";
    more.className = "admin-line-more";
    more.setAttribute("aria-haspopup", "menu");
    more.setAttribute("aria-expanded", "false");
    more.setAttribute("aria-label", "更多");
    more.innerHTML = '<span aria-hidden="true">⋯</span>';

    const menu = document.createElement("div");
    menu.className = "admin-line-menu";
    menu.hidden = true;
    menu.setAttribute("role", "menu");

    function itemBtn(label, icon, className) {
      const b = document.createElement("button");
      b.type = "button";
      b.setAttribute("role", "menuitem");
      b.className = "admin-line-action" + (className ? " " + className : "");
      b.innerHTML = (icon || "") + "<span>" + label + "</span>";
      return b;
    }

    const btnEdit = itemBtn("修改", ICO.edit);
    const btnSort = itemBtn("排序", ICO.sort, "admin-line-sort");
    const sub = document.createElement("div");
    sub.className = "admin-line-sub";
    const btnUp = itemBtn("上移", ICO.up);
    const btnDown = itemBtn("下移", ICO.down);
    sub.append(btnUp, btnDown);
    const btnDel = itemBtn("删除", ICO.del, "is-danger");
    menu.append(btnEdit, btnSort, sub, btnDel);

    more.addEventListener("click", (e) => {
      e.stopPropagation();
      const open = menu.hidden;
      closeLineMenus(menu);
      menu.hidden = !open;
      menu.classList.remove("is-sorting");
      more.setAttribute("aria-expanded", open ? "true" : "false");
      if (open) {
        btnUp.disabled = !wrap.previousElementSibling;
        btnDown.disabled = !wrap.nextElementSibling;
      }
    });
    menu.addEventListener("click", (e) => e.stopPropagation());

    btnEdit.addEventListener("click", () => {
      closeLineMenus();
      setLineEditing(wrap, true);
    });
    btnSort.addEventListener("click", () => {
      menu.classList.toggle("is-sorting");
      btnUp.disabled = !wrap.previousElementSibling;
      btnDown.disabled = !wrap.nextElementSibling;
    });
    btnUp.addEventListener("click", () => { moveLine(wrap, -1); closeLineMenus(); });
    btnDown.addEventListener("click", () => { moveLine(wrap, 1); closeLineMenus(); });
    btnDel.addEventListener("click", () => {
      closeLineMenus();
      wrap.remove();
      relabel(box, kind);
    });

    const editor = document.createElement("div");
    editor.className = "admin-line-editor";
    const area = document.createElement("textarea");
    area.rows = 2;
    area.placeholder = "按引用格式填写一行…";
    area.value = hidden.value;
    const done = document.createElement("button");
    done.type = "button";
    done.className = "admin-btn-ghost";
    done.textContent = "完成";
    done.addEventListener("click", () => {
      setLineText(wrap, area.value.trim());
      setLineEditing(wrap, false);
    });
    editor.append(area, done);

    line.append(index, text, more, menu);
    wrap.append(hidden, line, editor);
    box.append(wrap);
    setLineText(wrap, hidden.value);
    relabel(box, kind);
    if (startEditing || !hidden.value) setLineEditing(wrap, true);
  }

  function addItem(kind, data, startEditing) {
    const meta = KINDS[kind];
    if (meta.fields[0] === "citation") {
      addLineItem(kind, data, startEditing);
      return;
    }
    const box = $(meta.box);
    const wrap = document.createElement("div");
    wrap.className = "admin-repeat-item";
    wrap.dataset.kind = kind;

    const head = document.createElement("div");
    head.className = "admin-repeat-head";
    const title = document.createElement("strong");
    const del = document.createElement("button");
    del.type = "button";
    del.className = "admin-btn-ghost admin-btn-small";
    del.textContent = "删除";
    del.addEventListener("click", () => {
      wrap.remove();
      relabel(box, kind);
    });
    head.append(title, del);

    const grid = document.createElement("div");
    grid.className = "admin-repeat-grid";
    meta.fields.forEach((name) => {
      const label = document.createElement("label");
      label.className = "admin-field";
      const span = document.createElement("span");
      span.textContent = LABELS[name] || name;
      const input = document.createElement("input");
      input.type = "text";
      input.dataset.field = name;
      input.value = (data && data[name]) || "";
      label.append(span, input);
      grid.append(label);
    });
    wrap.append(head, grid);
    box.append(wrap);
    relabel(box, kind);
  }

  function fillList(kind, rows) {
    const box = $(KINDS[kind].box);
    box.innerHTML = "";
    const meta = KINDS[kind];
    const list = rows && rows.length ? rows : (meta.fields[0] === "citation" ? [] : [{}]);
    list.forEach((row) => addItem(kind, row, false));
  }

  function collectList(kind) {
    const meta = KINDS[kind];
    return Array.from($(meta.box).querySelectorAll(".admin-repeat-item")).map((item) => {
      const row = {};
      meta.fields.forEach((f) => {
        row[f] = (item.querySelector('[data-field="' + f + '"]')?.value || "").trim();
      });
      return row;
    }).filter((row) => meta.fields.some((f) => row[f]));
  }

  function fillForm(about) {
    $("ab-name-en").value = about.name_en || "";
    $("ab-name-zh").value = about.name_zh || "";
    $("ab-email").value = about.email || "";
    $("ab-email-alt").value = about.email_alt || "";
    $("ab-loc-zh").value = about.location_zh || "";
    $("ab-loc-en").value = about.location_en || "";
    $("ab-portrait").value = about.portrait || "";
    $("ab-bio").value = about.bio || "";
    if ($("ab-bio-en")) $("ab-bio-en").value = about.bio_en || "";
    $("ab-sample").checked = !!about.sample;
    fillList("edu", about.education);
    fillList("project", about.projects);
    fillList("paper", about.papers);
  }

  function readForm() {
    return {
      name_en: ($("ab-name-en").value || "").trim(),
      name_zh: ($("ab-name-zh").value || "").trim(),
      email: ($("ab-email").value || "").trim(),
      email_alt: ($("ab-email-alt").value || "").trim(),
      location_zh: ($("ab-loc-zh").value || "").trim(),
      location_en: ($("ab-loc-en").value || "").trim(),
      portrait: ($("ab-portrait").value || "").trim(),
      bio: ($("ab-bio").value || "").replace(/\r\n/g, "\n"),
      bio_en: (($("ab-bio-en") && $("ab-bio-en").value) || "").replace(/\r\n/g, "\n"),
      sample: $("ab-sample").checked,
      education: collectList("edu"),
      projects: collectList("project"),
      papers: collectList("paper"),
    };
  }

  async function connectAbout() {
    setStatus("检测中…", false);
    if (!isLocalPreview() && !aboutPassword()) {
      $("about-form").hidden = true;
      $("about-offline").hidden = false;
      setOfflineMessage("请先登录后再编辑主页。");
      setStatus("请先登录", false);
      log("请先登录后再编辑主页。", "error");
      return;
    }
    try {
      const data = await aboutApi("/api/about");
      fillForm(data.about || {});
      $("about-form").hidden = false;
      $("about-offline").hidden = true;
      if (isLocalPreview()) {
        setStatus("已连接本机预览", true);
        log("已加载本机主页字段。");
      } else {
        setStatus("已加载主页字段", true);
        log("已加载主页字段。");
      }
    } catch (e) {
      $("about-form").hidden = true;
      $("about-offline").hidden = false;
      const msg = isLocalPreview()
        ? ("本机编辑服务未开启或连不上（" + e.message + "）。请确认 1316 已打开。")
        : ("主页编辑服务连不上（" + e.message + "）。请先登录，并确认 Worker 可用。");
      setOfflineMessage(msg);
      setStatus(isLocalPreview() ? "本机服务未开启" : "请先登录或重试", false);
      log(msg, "error");
    }
  }

  async function saveAbout(event) {
    event.preventDefault();
    const about = readForm();
    if (!about.name_en && !about.name_zh) {
      log("请至少填写一个名字。", "error");
      setStatus("请至少填写一个名字。", false);
      return;
    }
    try {
      await aboutApi("/api/about", "POST", { about });
      log(isLocalPreview()
        ? "主页已保存到本机预览。刷新首页即可看到。"
        : "主页已保存，将写入仓库的 main 分支。");
      setStatus("已保存", true);
      const notice = $("admin-notice");
      if (notice) { notice.hidden = true; notice.textContent = ""; }
    } catch (e) {
      log("保存失败：" + e.message, "error");
      setStatus("保存失败", false);
    }
  }

  $("btn-ab-edu").addEventListener("click", () => addItem("edu", {}));
  $("btn-ab-project").addEventListener("click", () => addItem("project", {}, true));
  $("btn-ab-paper").addEventListener("click", () => addItem("paper", {}, true));
  document.addEventListener("click", () => closeLineMenus());
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeLineMenus();
  });
  $("btn-about-retry").addEventListener("click", connectAbout);
  $("about-form").addEventListener("submit", saveAbout);
  window.AdminAbout = { connect: connectAbout };
  connectAbout();
})();

(function () {
  const $ = (id) => document.getElementById(id);
  // Local preview uses 1316; the live site uses the production Worker.
  const LOCAL_API = "http://127.0.0.1:1316/api/visits";
  const WORKER_API = "https://music-admin.shenck.workers.dev/api/visits";

  function defaultApiUrl() {
    const host = location.hostname;
    if (host === "127.0.0.1" || host === "localhost") return LOCAL_API;
    return WORKER_API;
  }

  function apiUrl() {
    try { return localStorage.getItem("taochin_visits_url") || defaultApiUrl(); }
    catch { return defaultApiUrl(); }
  }

  function adminPassword() {
    const el = $("admin-pwd");
    if (el && el.value) return el.value.trim();
    try { return sessionStorage.getItem("music_admin_pwd") || ""; }
    catch { return ""; }
  }

  function fmt(ts) {
    if (!ts) return "—";
    const d = new Date(ts);
    if (isNaN(d)) return ts;
    const parts = new Intl.DateTimeFormat("zh-CN", {
      timeZone: "Asia/Shanghai",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).formatToParts(d);
    const get = (t) => (parts.find((p) => p.type === t) || {}).value || "";
    return get("year") + "-" + get("month") + "-" + get("day") + " " + get("hour") + ":" + get("minute") + ":" + get("second");
  }

  function fillTable(table, rows, cols) {
    const body = table && table.tBodies[0];
    if (!body) return;
    body.replaceChildren();
    if (!rows.length) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = cols;
      td.className = "admin-muted";
      td.textContent = "还没有记录。";
      tr.append(td);
      body.append(tr);
      return;
    }
    rows.forEach((row) => body.append(row));
  }

  function cell(text) {
    const td = document.createElement("td");
    td.textContent = text;
    return td;
  }

  async function load() {
    const offline = $("visits-offline");
    const summary = $("visits-summary");
    try {
      const headers = { "Accept": "application/json" };
      const pwd = adminPassword();
      if (pwd) headers.Authorization = "Bearer " + pwd;
      const res = await fetch(apiUrl(), { headers });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || ("HTTP " + res.status));
      if (offline) offline.hidden = true;
      if (summary) summary.textContent = "总访问 " + (data.total || 0);
      const byIp = Array.isArray(data.by_ip) ? data.by_ip : [];
      const recent = Array.isArray(data.recent) ? data.recent : [];
      fillTable($("visits-by-ip"), byIp.map((row) => {
        const tr = document.createElement("tr");
        tr.append(cell(row.ip || "—"), cell(String(row.count || 0)), cell(fmt(row.first)), cell(fmt(row.last)));
        return tr;
      }), 4);
      fillTable($("visits-recent"), recent.map((row) => {
        const tr = document.createElement("tr");
        tr.append(cell(fmt(row.at)), cell(row.ip || "—"), cell(row.path || "—"));
        return tr;
      }), 3);
    } catch (e) {
      if (offline) {
        offline.hidden = false;
        offline.textContent = "访客记录服务连不上（" + e.message + "）。本地预览请确认 1316 已打开；线上请确认已登录且 Worker 可用。";
      }
      if (summary) summary.textContent = "总访问 —";
      fillTable($("visits-by-ip"), [], 4);
      fillTable($("visits-recent"), [], 3);
    }
  }

  if ($("btn-visits-reload")) $("btn-visits-reload").addEventListener("click", load);
  window.AdminVisits = { load };
})();


(function () {
  const $ = (id) => document.getElementById(id);
  const LOCAL = "http://127.0.0.1:1316";
  const DEFAULT_WORKER = "https://music-admin.shenck.workers.dev";
  const DEFAULT_STATUS = "in progress · grades posted so far";

  function isLocalPreview() {
    const host = location.hostname;
    return host === "127.0.0.1" || host === "localhost";
  }

  function docsBase() {
    if (isLocalPreview()) return LOCAL;
    const el = $("worker-url");
    return ((el && el.value) || DEFAULT_WORKER).replace(/\/+$/, "");
  }

  function docsHeaders(extra) {
    const headers = Object.assign({ "Accept": "application/json" }, extra || {});
    if (!isLocalPreview()) {
      const el = $("admin-pwd");
      let pwd = (el && el.value) || "";
      if (!pwd) {
        try { pwd = sessionStorage.getItem("music_admin_pwd") || ""; } catch (e) { pwd = ""; }
      }
      if (pwd) headers.Authorization = "Bearer " + pwd;
    }
    return headers;
  }

  function setStatus(id, msg, ok) {
    const el = $(id);
    if (!el) return;
    el.hidden = !msg;
    el.textContent = msg || "";
    el.classList.toggle("ok", !!ok);
  }

  function fmtSize(n) {
    if (!n && n !== 0) return "";
    if (n < 1024) return n + " B";
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
    return (n / (1024 * 1024)).toFixed(1) + " MB";
  }

  async function docsApi(path, opts) {
    opts = opts || {};
    opts.headers = docsHeaders(opts.headers);
    const res = await fetch(docsBase() + path, opts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || ("HTTP " + res.status));
    return data;
  }

  function fillMeta(kind, info) {
    const el = $("docs-" + kind + "-meta");
    if (!el) return;
    if (!info || !info.exists) {
      el.textContent = "工作区里还没有这个 PDF。";
      return;
    }
    el.textContent = "当前文件 " + (info.path || ("static/files/" + kind + ".pdf")) + (info.size ? " · " + fmtSize(info.size) : "");
  }

  function yearRow(data) {
    const wrap = document.createElement("div");
    wrap.className = "admin-repeat-item";
    data = data || {};
    const inProg = !!data.in_progress;
    wrap.innerHTML =
      '<div class="admin-repeat-head"><strong class="gpa-year-title">学年</strong>' +
      '<button type="button" class="admin-btn-ghost admin-btn-small gpa-year-del">删除</button></div>' +
      '<div class="admin-gpa-year-grid">' +
      '<label class="admin-field"><span>名称（英文）</span><input type="text" data-f="label"></label>' +
      '<label class="admin-field"><span>学年</span><input type="text" data-f="span"></label>' +
      '<label class="admin-field"><span>GPA</span><input type="text" inputmode="decimal" data-f="gpa"></label>' +
      '<label class="admin-field"><span>学分说明（英文）</span><input type="text" data-f="detail"></label>' +
      '<label class="admin-check admin-field-span"><input type="checkbox" data-f="in_progress"' + (inProg ? " checked" : "") + '><span>进行中（仅已公布成绩）</span></label>' +
      '<label class="admin-field admin-field-span gpa-status-field"><span>进行中说明（英文）</span><input type="text" data-f="status"></label>' +
      "</div>";
    wrap.querySelector('[data-f="label"]').value = data.label || "";
    wrap.querySelector('[data-f="span"]').value = data.span || "";
    wrap.querySelector('[data-f="gpa"]').value = data.gpa != null ? data.gpa : "";
    wrap.querySelector('[data-f="detail"]').value = data.detail || "";
    wrap.querySelector('[data-f="status"]').value = data.status || (inProg ? DEFAULT_STATUS : "");
    const box = wrap.querySelector('[data-f="in_progress"]');
    const statusField = wrap.querySelector(".gpa-status-field");
    function sync() {
      statusField.hidden = !box.checked;
      if (box.checked && !wrap.querySelector('[data-f="status"]').value) {
        wrap.querySelector('[data-f="status"]').value = DEFAULT_STATUS;
      }
    }
    box.addEventListener("change", sync);
    sync();
    wrap.querySelector(".gpa-year-del").addEventListener("click", () => {
      wrap.remove();
      relabelYears();
    });
    return wrap;
  }

  function relabelYears() {
    const box = $("gpa-years");
    if (!box) return;
    Array.from(box.children).forEach((item, i) => {
      const title = item.querySelector(".gpa-year-title");
      if (title) title.textContent = "学年 " + (i + 1);
    });
  }

  function fillGpa(gpa) {
    gpa = gpa || {};
    $("gpa-cumulative").value = gpa.cumulative != null ? gpa.cumulative : "";
    $("gpa-scale").value = "4.30";
    $("gpa-credits").value = gpa.cumulative_credits || "";
    $("gpa-remark").value = gpa.remark || "";
    const box = $("gpa-years");
    box.innerHTML = "";
    const years = Array.isArray(gpa.years) && gpa.years.length ? gpa.years : [{}];
    years.forEach((y) => box.append(yearRow(y)));
    relabelYears();
  }

  function readGpa() {
    const years = Array.from($("gpa-years").querySelectorAll(".admin-repeat-item")).map((item) => {
      const val = (name) => (item.querySelector('[data-f="' + name + '"]')?.value || "").trim();
      const row = {
        label: val("label"),
        span: val("span"),
        gpa: val("gpa"),
        detail: val("detail"),
      };
      const box = item.querySelector('[data-f="in_progress"]');
      if (box && box.checked) {
        row.in_progress = true;
        row.status = val("status") || DEFAULT_STATUS;
      }
      return row;
    });
    return {
      scale: 4.30,
      cumulative: $("gpa-cumulative").value,
      cumulative_credits: $("gpa-credits").value,
      remark: $("gpa-remark").value,
      years,
    };
  }

  async function load() {
    const offline = $("docs-offline");
    try {
      const files = await docsApi("/api/documents");
      const gpa = await docsApi("/api/gpa");
      if (offline) offline.hidden = true;
      fillMeta("cv", files.files && files.files.cv);
      fillMeta("transcript", files.files && files.files.transcript);
      fillGpa(gpa.gpa);
    } catch (e) {
      if (offline) {
        offline.hidden = false;
        offline.textContent = isLocalPreview()
          ? ("本机编辑服务未开启或连不上（" + e.message + "）。请确认 1316 已打开。")
          : ("文档服务连不上（" + e.message + "）。");
      }
    }
  }

  async function upload(kind) {
    const input = $("docs-" + kind + "-file");
    const status = "docs-" + kind + "-status";
    const file = input && input.files && input.files[0];
    if (!file) {
      setStatus(status, "请先选择一个 PDF 文件。", false);
      return;
    }
    if (file.type && file.type !== "application/pdf") {
      setStatus(status, "只接受 PDF 文件。", false);
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setStatus(status, "文件过大（最大 5 MB）。", false);
      return;
    }
    setStatus(status, "正在上传…", true);
    try {
      const buf = await file.arrayBuffer();
      const data = await docsApi("/api/documents/" + kind, {
        method: "PUT",
        headers: docsHeaders({ "Content-Type": "application/pdf" }),
        body: buf,
      });
      fillMeta(kind, data.file);
      input.value = "";
      setStatus(status, "已保存到本机工作区。刷新预览页即可看到。", true);
    } catch (e) {
      setStatus(status, "上传失败：" + e.message, false);
    }
  }

  async function saveGpa(event) {
    event.preventDefault();
    setStatus("gpa-status", "正在保存…", true);
    try {
      const data = await docsApi("/api/gpa", {
        method: "PUT",
        headers: docsHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ gpa: readGpa() }),
      });
      fillGpa(data.gpa);
      setStatus("gpa-status", "GPA 已保存。刷新成绩单预览页即可看到图表更新。", true);
    } catch (e) {
      setStatus("gpa-status", "保存失败：" + e.message, false);
    }
  }

  if ($("docs-cv-upload")) $("docs-cv-upload").addEventListener("click", () => upload("cv"));
  if ($("docs-transcript-upload")) $("docs-transcript-upload").addEventListener("click", () => upload("transcript"));
  if ($("gpa-add-year")) $("gpa-add-year").addEventListener("click", () => {
    $("gpa-years").append(yearRow({}));
    relabelYears();
  });
  if ($("docs-gpa-form")) $("docs-gpa-form").addEventListener("submit", saveGpa);
  window.AdminDocs = { load };
  if ($("pane-docs") && !$("pane-docs").hidden) load();
})();


(function () {
  const $ = (id) => document.getElementById(id);
  const LOCAL = "http://127.0.0.1:1316";
  const DEFAULT_WORKER = "https://music-admin.shenck.workers.dev";
  const MAX_OUT = 5 * 1024 * 1024;
  const MAX_SRC = 15 * 1024 * 1024;
  const MAX_W = 1600;
  const ASPECT = 5 / 4; // height / width

  let srcUrl = "";
  let img = null;
  let zoom = 1;
  let panX = 0;
  let panY = 0;
  let drag = null;

  function isLocalPreview() {
    const host = location.hostname;
    return host === "127.0.0.1" || host === "localhost";
  }

  function apiBase() {
    if (isLocalPreview()) return LOCAL;
    const el = $("worker-url");
    return ((el && el.value) || DEFAULT_WORKER).replace(/\/+$/, "");
  }

  function apiHeaders(extra) {
    const headers = Object.assign({ "Accept": "application/json" }, extra || {});
    if (!isLocalPreview()) {
      const el = $("admin-pwd");
      let pwd = (el && el.value) || "";
      if (!pwd) {
        try { pwd = sessionStorage.getItem("music_admin_pwd") || ""; } catch (e) { pwd = ""; }
      }
      if (pwd) headers.Authorization = "Bearer " + pwd;
    }
    return headers;
  }

  function setStatus(msg, ok) {
    const el = $("ab-portrait-status");
    if (!el) return;
    el.hidden = !msg;
    el.textContent = msg || "";
    el.classList.toggle("ok", !!ok);
  }

  function fmtSize(n) {
    if (!n && n !== 0) return "";
    if (n < 1024) return n + " B";
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
    return (n / (1024 * 1024)).toFixed(1) + " MB";
  }

  async function api(path, opts) {
    opts = opts || {};
    opts.headers = apiHeaders(opts.headers);
    const res = await fetch(apiBase() + path, opts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || ("HTTP " + res.status));
    return data;
  }

  function publicPortraitSrc() {
    const preview = $("ab-portrait-preview");
    if (!preview) return "/images/portrait.jpg";
    return preview.getAttribute("data-src") || preview.getAttribute("src") || "/images/portrait.jpg";
  }

  function stageSize() {
    const stage = $("ab-crop-stage");
    const w = stage.clientWidth || 280;
    const h = w * ASPECT;
    return { w: w, h: h };
  }

  function coverScale() {
    const s = stageSize();
    return Math.max(s.w / img.naturalWidth, s.h / img.naturalHeight);
  }

  function scale() {
    return coverScale() * zoom;
  }

  function clampPan() {
    const s = stageSize();
    const sc = scale();
    const iw = img.naturalWidth * sc;
    const ih = img.naturalHeight * sc;
    panX = Math.min(0, Math.max(s.w - iw, panX));
    panY = Math.min(0, Math.max(s.h - ih, panY));
  }

  function applyTransform() {
    const cropImg = $("ab-crop-img");
    if (!cropImg || !img) return;
    clampPan();
    const sc = scale();
    cropImg.style.width = img.naturalWidth * sc + "px";
    cropImg.style.height = img.naturalHeight * sc + "px";
    cropImg.style.transform = "translate(" + panX + "px, " + panY + "px)";
  }

  function centerPan() {
    const s = stageSize();
    const sc = scale();
    panX = (s.w - img.naturalWidth * sc) / 2;
    panY = (s.h - img.naturalHeight * sc) / 2;
  }

  function openCrop(url) {
    const crop = $("ab-crop");
    const cropImg = $("ab-crop-img");
    const zoomEl = $("ab-crop-zoom");
    if (srcUrl && srcUrl.indexOf("blob:") === 0) URL.revokeObjectURL(srcUrl);
    srcUrl = url;
    img = new Image();
    img.onload = function () {
      cropImg.src = url;
      zoom = 1;
      if (zoomEl) zoomEl.value = "100";
      crop.hidden = false;
      centerPan();
      applyTransform();
      setStatus("已载入，按 4:5 调整后再保存。", true);
    };
    img.onerror = function () {
      setStatus("无法读取这张图片。", false);
    };
    img.src = url;
  }

  function closeCrop() {
    const crop = $("ab-crop");
    if (crop) crop.hidden = true;
    const file = $("ab-portrait-file");
    if (file) file.value = "";
    if (srcUrl && srcUrl.indexOf("blob:") === 0) {
      URL.revokeObjectURL(srcUrl);
      srcUrl = "";
    }
    img = null;
  }

  function exportJpeg() {
    return new Promise(function (resolve, reject) {
      if (!img) return reject(new Error("还没有载入图片"));
      const s = stageSize();
      const sc = scale();
      let sx = -panX / sc;
      let sy = -panY / sc;
      let sw = s.w / sc;
      let sh = s.h / sc;
      sx = Math.max(0, Math.min(img.naturalWidth - 1, sx));
      sy = Math.max(0, Math.min(img.naturalHeight - 1, sy));
      sw = Math.max(1, Math.min(img.naturalWidth - sx, sw));
      sh = Math.max(1, Math.min(img.naturalHeight - sy, sh));
      let outW = Math.round(sw);
      let outH = Math.round(outW * ASPECT);
      if (outW > MAX_W) {
        outW = MAX_W;
        outH = Math.round(outW * ASPECT);
      }
      const canvas = document.createElement("canvas");
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, outW, outH);
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);
      let quality = 0.92;
      const tryBlob = function () {
        canvas.toBlob(function (blob) {
          if (!blob) return reject(new Error("无法导出 JPEG"));
          if (blob.size > MAX_OUT && quality > 0.6) {
            quality -= 0.08;
            tryBlob();
            return;
          }
          if (blob.size > MAX_OUT) return reject(new Error("裁剪后的图片仍超过 5 MB"));
          resolve(blob);
        }, "image/jpeg", quality);
      };
      tryBlob();
    });
  }

  async function loadMeta() {
    const meta = $("ab-portrait-meta");
    const preview = $("ab-portrait-preview");
    if (preview && !preview.getAttribute("data-src")) {
      preview.setAttribute("data-src", preview.getAttribute("src") || "");
    }
    try {
      const data = await api("/api/portrait");
      const file = data.file || {};
      if (meta) {
        meta.textContent = file.exists
          ? ("当前文件 " + (file.path || "static/images/portrait.jpg") + (file.size ? " · " + fmtSize(file.size) : ""))
          : "工作区里还没有主页照片。";
      }
      if (preview && file.exists) {
        const base = (preview.getAttribute("data-src") || "/images/portrait.jpg").split("?")[0];
        preview.src = base + "?t=" + Date.now();
      }
    } catch (e) {
      if (meta) meta.textContent = "还不能读取当前照片（" + e.message + "）。本地预览请确认 1316 已打开。";
    }
  }

  async function saveCrop() {
    setStatus("正在保存…", false);
    try {
      const blob = await exportJpeg();
      const buf = await blob.arrayBuffer();
      const data = await api("/api/portrait", {
        method: "PUT",
        headers: { "Content-Type": "image/jpeg" },
        body: buf,
      });
      if ($("ab-portrait") && data.file && data.file.rel) {
        $("ab-portrait").value = data.file.rel;
      }
      closeCrop();
      await loadMeta();
      setStatus("照片已保存。刷新首页即可看到。", true);
    } catch (e) {
      setStatus("保存失败：" + e.message, false);
    }
  }

  function onFile(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    if (file.size > MAX_SRC) {
      setStatus("图片太大（请小于 15 MB）。", false);
      event.target.value = "";
      return;
    }
    if (!/^image\/(jpeg|jpg|png|webp)$/i.test(file.type) && !/\.(jpe?g|png|webp)$/i.test(file.name || "")) {
      setStatus("请选择 JPEG、PNG 或 WebP。", false);
      event.target.value = "";
      return;
    }
    openCrop(URL.createObjectURL(file));
  }

  function recropCurrent() {
    const src = publicPortraitSrc().split("?")[0] + "?t=" + Date.now();
    openCrop(src);
  }

  function bindStage() {
    const stage = $("ab-crop-stage");
    const zoomEl = $("ab-crop-zoom");
    if (!stage) return;
    stage.addEventListener("pointerdown", function (e) {
      if (!img) return;
      stage.setPointerCapture(e.pointerId);
      stage.classList.add("is-dragging");
      drag = { x: e.clientX, y: e.clientY, panX: panX, panY: panY };
    });
    stage.addEventListener("pointermove", function (e) {
      if (!drag) return;
      panX = drag.panX + (e.clientX - drag.x);
      panY = drag.panY + (e.clientY - drag.y);
      applyTransform();
    });
    function endDrag(e) {
      if (!drag) return;
      try { stage.releasePointerCapture(e.pointerId); } catch (err) {}
      stage.classList.remove("is-dragging");
      drag = null;
    }
    stage.addEventListener("pointerup", endDrag);
    stage.addEventListener("pointercancel", endDrag);
    stage.addEventListener("wheel", function (e) {
      if (!img) return;
      e.preventDefault();
      const next = Math.max(1, Math.min(4, zoom * (e.deltaY < 0 ? 1.06 : 0.94)));
      zoom = next;
      if (zoomEl) zoomEl.value = String(Math.round(zoom * 100));
      applyTransform();
    }, { passive: false });
    if (zoomEl) {
      zoomEl.addEventListener("input", function () {
        zoom = Math.max(1, Number(zoomEl.value) / 100);
        applyTransform();
      });
    }
  }

  function load() {
    loadMeta();
  }

  if ($("ab-portrait-file")) $("ab-portrait-file").addEventListener("change", onFile);
  if ($("ab-portrait-recrop")) $("ab-portrait-recrop").addEventListener("click", recropCurrent);
  if ($("ab-crop-save")) $("ab-crop-save").addEventListener("click", saveCrop);
  if ($("ab-crop-cancel")) $("ab-crop-cancel").addEventListener("click", function () {
    closeCrop();
    setStatus("", false);
  });
  bindStage();
  window.AdminPortrait = { load: load };
  load();
})();


(function () {
  const $ = (id) => document.getElementById(id);
  const DEFAULT_WORKER = "https://music-admin.shenck.workers.dev";

  function isLocalPreview() {
    const host = location.hostname;
    return host === "127.0.0.1" || host === "localhost";
  }

  function apiBase() {
    const el = $("worker-url");
    return ((el && el.value) || DEFAULT_WORKER).replace(/\/+$/, "");
  }

  function headers(extra) {
    const h = Object.assign({ "Accept": "application/json", "Content-Type": "application/json" }, extra || {});
    const el = $("admin-pwd");
    let pwd = (el && el.value) || "";
    if (!pwd) {
      try { pwd = sessionStorage.getItem("music_admin_pwd") || ""; } catch (e) { pwd = ""; }
    }
    if (pwd) h.Authorization = "Bearer " + pwd;
    return h;
  }

  function setStatus(msg, ok) {
    const el = $("notes-status");
    if (!el) return;
    el.hidden = !msg;
    el.textContent = msg || "";
    el.classList.toggle("ok", !!ok);
  }

  async function api(path, opts) {
    opts = opts || {};
    opts.headers = headers(opts.headers);
    const res = await fetch(apiBase() + path, opts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || ("HTTP " + res.status));
    return data;
  }

  let categories = [];
  let notes = [];
  let currentSlug = "";

  function selectedCategory() {
    const el = $("notes-category");
    return (el && el.value) || "";
  }

  function fillCategories(list, keep) {
    categories = list || [];
    const el = $("notes-category");
    if (!el) return;
    const prev = keep || el.value || "";
    el.innerHTML = "";
    if (!categories.length) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = "还没有分类";
      el.appendChild(opt);
      return;
    }
    categories.forEach((c) => {
      const opt = document.createElement("option");
      opt.value = c.slug;
      opt.textContent = c.title ? (c.title + " (" + c.slug + ")") : c.slug;
      el.appendChild(opt);
    });
    if (prev && categories.some((c) => c.slug === prev)) el.value = prev;
  }

  function fillList(list) {
    notes = list || [];
    const ol = $("notes-list");
    if (!ol) return;
    ol.innerHTML = "";
    if (!notes.length) {
      const li = document.createElement("li");
      li.className = "admin-muted";
      li.textContent = selectedCategory() ? "这个分类下还没有笔记。" : "请先选择分类。";
      ol.appendChild(li);
      return;
    }
    notes.forEach((n) => {
      const li = document.createElement("li");
      li.className = "admin-list-item";
      if (n.slug === currentSlug) li.classList.add("is-on");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "admin-list-pick";
      btn.textContent = (n.title || n.slug) + (n.draft ? "（草稿）" : "") + (n.date ? "  " + n.date : "");
      btn.addEventListener("click", () => openNote(n.slug));
      li.appendChild(btn);
      ol.appendChild(li);
    });
  }

  function resetForm() {
    currentSlug = "";
    if ($("notes-editing")) $("notes-editing").value = "";
    if ($("notes-title")) $("notes-title").value = "";
    if ($("notes-slug")) {
      $("notes-slug").value = "";
      $("notes-slug").readOnly = false;
    }
    if ($("notes-date")) $("notes-date").value = "";
    if ($("notes-draft")) $("notes-draft").checked = false;
    if ($("notes-body")) $("notes-body").value = "";
    fillList(notes);
  }

  async function loadCategories() {
    const data = await api("/api/categories");
    fillCategories(data.categories || []);
  }

  async function loadNotes() {
    const cat = selectedCategory();
    if (!cat) {
      fillList([]);
      return;
    }
    const data = await api("/api/notes?category=" + encodeURIComponent(cat));
    fillList(data.notes || []);
  }

  async function openNote(slug) {
    const cat = selectedCategory();
    if (!cat || !slug) return;
    setStatus("正在打开…", false);
    try {
      const data = await api("/api/notes/" + encodeURIComponent(cat) + "/" + encodeURIComponent(slug));
      const n = data.note || {};
      currentSlug = n.slug || slug;
      $("notes-editing").value = currentSlug;
      $("notes-title").value = n.title || "";
      $("notes-slug").value = currentSlug;
      $("notes-slug").readOnly = true;
      $("notes-date").value = (n.date || "").slice(0, 10);
      $("notes-draft").checked = !!n.draft;
      $("notes-body").value = n.body || "";
      fillList(notes);
      setStatus("已载入 " + currentSlug, true);
    } catch (e) {
      setStatus("打开失败：" + e.message, false);
    }
  }

  async function saveNote(ev) {
    if (ev) ev.preventDefault();
    const cat = selectedCategory();
    if (!cat) {
      setStatus("请先选择分类。", false);
      return;
    }
    const title = ($("notes-title").value || "").trim();
    if (!title) {
      setStatus("标题不能为空。", false);
      return;
    }
    const isNew = !currentSlug;
    const slug = isNew ? ($("notes-slug").value || "").trim().toLowerCase() : currentSlug;
    if (!slug) {
      setStatus("新建笔记需要填写路径 slug。", false);
      return;
    }
    const note = {
      slug: slug,
      title: title,
      date: ($("notes-date").value || "").trim(),
      draft: !!($("notes-draft") && $("notes-draft").checked),
      body: ($("notes-body").value || "").replace(/\r\n/g, "\n"),
    };
    setStatus("正在保存（会写入 GitHub main）…", false);
    try {
      if (isNew) {
        const data = await api("/api/notes", { method: "POST", body: JSON.stringify({ note: Object.assign({ category: cat }, note) }) });
        currentSlug = (data.note && data.note.slug) || slug;
        $("notes-editing").value = currentSlug;
        $("notes-slug").value = currentSlug;
        $("notes-slug").readOnly = true;
      } else {
        await api("/api/notes/" + encodeURIComponent(cat) + "/" + encodeURIComponent(slug), {
          method: "PUT",
          body: JSON.stringify({ note: note }),
        });
      }
      await loadNotes();
      setStatus("已保存。约一分钟后会出现在站点上（需已部署到 main）。", true);
    } catch (e) {
      setStatus("保存失败：" + e.message, false);
    }
  }

  async function deleteNote() {
    const cat = selectedCategory();
    if (!cat || !currentSlug) {
      setStatus("请先打开一篇要删除的笔记。", false);
      return;
    }
    if (!confirm("确定删除「" + (($("notes-title") && $("notes-title").value) || currentSlug) + "」？这会写入 GitHub main。")) return;
    setStatus("正在删除…", false);
    try {
      await api("/api/notes/" + encodeURIComponent(cat) + "/" + encodeURIComponent(currentSlug), { method: "DELETE" });
      resetForm();
      await loadNotes();
      setStatus("已删除。", true);
    } catch (e) {
      setStatus("删除失败：" + e.message, false);
    }
  }

  async function addCategory() {
    const title = ($("notes-cat-title").value || "").trim();
    const slug = ($("notes-cat-slug").value || "").trim().toLowerCase();
    if (!title || !slug) {
      setStatus("添加分类需要名称和 slug。", false);
      return;
    }
    if (!confirm("确定添加分类「" + title + "」？这会写入 GitHub main。")) return;
    setStatus("正在添加分类…", false);
    try {
      await api("/api/categories", { method: "POST", body: JSON.stringify({ category: { title: title, slug: slug } }) });
      $("notes-cat-title").value = "";
      $("notes-cat-slug").value = "";
      await loadCategories();
      $("notes-category").value = slug;
      await loadNotes();
      setStatus("分类已添加。", true);
    } catch (e) {
      setStatus("添加分类失败：" + e.message, false);
    }
  }

  async function load() {
    setStatus("正在从 Worker 读取分类…", false);
    try {
      await loadCategories();
      await loadNotes();
      setStatus(categories.length ? "已连接。" : "还没有分类。", true);
    } catch (e) {
      setStatus("连不上笔记接口：" + e.message + (isLocalPreview() ? " 请先在后台登录；笔记走线上 Worker，不会写到本机 1316。" : ""), false);
    }
  }

  if ($("notes-category")) $("notes-category").addEventListener("change", function () {
    resetForm();
    loadNotes().catch((e) => setStatus("读取笔记失败：" + e.message, false));
  });
  if ($("notes-form")) $("notes-form").addEventListener("submit", saveNote);
  if ($("btn-notes-new")) $("btn-notes-new").addEventListener("click", function () {
    resetForm();
    setStatus("正在写新一篇。保存才会提交到 main。", true);
  });
  if ($("btn-notes-delete")) $("btn-notes-delete").addEventListener("click", deleteNote);
  if ($("btn-notes-add-cat")) $("btn-notes-add-cat").addEventListener("click", addCategory);
  if ($("btn-notes-reload")) $("btn-notes-reload").addEventListener("click", load);
  window.AdminNotes = { load: load };
})();
