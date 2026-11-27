(() => {
  const KEY = "taochin-lang";
  const ZH = "zh-CN";

  function stored() {
    try {
      const v = localStorage.getItem(KEY);
      if (v === "en" || v === "zh") return v;
    } catch {}
    return "zh";
  }

  function apply(lang) {
    document.documentElement.lang = lang === "en" ? "en" : ZH;
    document.querySelectorAll(".lang-btn[data-lang]").forEach((btn) => {
      const on = btn.getAttribute("data-lang") === lang;
      btn.classList.toggle("is-on", on);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
    });
    document.querySelectorAll("[data-i18n-aria-zh]").forEach((el) => {
      const text = el.getAttribute(lang === "en" ? "data-i18n-aria-en" : "data-i18n-aria-zh");
      if (text) el.setAttribute("aria-label", text);
    });
    document.querySelectorAll("[data-i18n-alt-zh]").forEach((el) => {
      const text = el.getAttribute(lang === "en" ? "data-i18n-alt-en" : "data-i18n-alt-zh");
      if (text) el.setAttribute("alt", text);
    });
    document.querySelectorAll("[data-i18n-title-zh]").forEach((el) => {
      const text = el.getAttribute(lang === "en" ? "data-i18n-title-en" : "data-i18n-title-zh");
      if (text) el.setAttribute("title", text);
    });
    const desk = document.querySelector(".desk");
    if (desk) {
      const t = desk.getAttribute(lang === "en" ? "data-title-en" : "data-title-zh");
      if (t) document.title = t;
    }
    document.dispatchEvent(new CustomEvent("taochin:lang", { detail: { lang } }));
  }

  function set(lang) {
    if (lang !== "en") lang = "zh";
    try { localStorage.setItem(KEY, lang); } catch {}
    apply(lang);
  }

  function bind() {
    document.querySelectorAll(".lang-btn[data-lang]").forEach((btn) => {
      if (btn.dataset.bound === "1") return;
      btn.dataset.bound = "1";
      btn.addEventListener("click", () => set(btn.getAttribute("data-lang")));
    });
    apply(stored());
  }

  window.TaoChnI18n = {
    get: stored,
    set,
    t(zh, en) { return stored() === "en" ? en : zh; },
  };

  document.addEventListener("DOMContentLoaded", bind);
  document.addEventListener("taochin:page", bind);
  if (document.readyState !== "loading") bind();
})();
