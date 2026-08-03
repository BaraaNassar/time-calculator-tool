(function () {
  "use strict";

  const THEME_KEY = "timeCalculatorTheme";
  let toastTimer;

  function normalizeArabicDigits(value) {
    return String(value ?? "")
      .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
      .replace(/[۰-۹]/g, (digit) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)));
  }

  function normalizeTimeInput(input) {
    const normalized = normalizeArabicDigits(input.value).replace(/[^0-9]/g, "");
    if (input.value !== normalized) input.value = normalized;
    input.classList.remove("invalid");
  }

  function showToast(message) {
    const toast = document.getElementById("toast");
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add("visible");
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.remove("visible"), 2600);
  }

  function applyTheme(theme, persist = false) {
    const selected = theme === "light" ? "light" : "dark";
    document.documentElement.dataset.theme = selected;
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.content = selected === "dark" ? "#080b14" : "#f5f7ff";

    const button = document.getElementById("themeToggle");
    const label = document.getElementById("themeLabel");
    const isLight = selected === "light";
    if (button) {
      button.setAttribute("aria-pressed", String(isLight));
      button.setAttribute("aria-label", isLight ? "تفعيل الوضع الداكن" : "تفعيل الوضع المضيء");
    }
    if (label) label.textContent = isLight ? "الوضع الداكن" : "الوضع المضيء";

    if (persist) {
      try { localStorage.setItem(THEME_KEY, selected); } catch { /* storage unavailable */ }
    }
  }

  function initializeTheme() {
    let savedTheme = "dark";
    try { savedTheme = localStorage.getItem(THEME_KEY) || "dark"; } catch { /* use default */ }
    applyTheme(savedTheme);
  }

  function toggleTheme() {
    const nextTheme = document.documentElement.dataset.theme === "light" ? "dark" : "light";
    applyTheme(nextTheme, true);
    showToast(nextTheme === "light" ? "تم تفعيل الوضع المضيء." : "تم تفعيل الوضع الداكن.");
  }

  function bindEvents() {
    document.getElementById("themeToggle")?.addEventListener("click", toggleTheme);
    document.getElementById("addTimeRowBtn")?.addEventListener("click", window.addTimeRow);
    document.getElementById("calculateTimeBtn")?.addEventListener("click", window.calculateTime);
    document.getElementById("calculateVideosBtn")?.addEventListener("click", window.calculateVideos);
    document.getElementById("clearHistoryBtn")?.addEventListener("click", window.clearHistory);

    document.getElementById("videoLinkForm")?.addEventListener("submit", (event) => {
      event.preventDefault();
      window.addVideoLink();
    });

    document.getElementById("timeRows")?.addEventListener("click", (event) => {
      const button = event.target.closest(".remove-time-row");
      if (button) window.removeTimeRow(button);
    });

    document.getElementById("timeRows")?.addEventListener("input", (event) => {
      if (event.target.matches(".time-input")) normalizeTimeInput(event.target);
    });

    document.getElementById("videoLinks")?.addEventListener("click", (event) => {
      const button = event.target.closest(".remove-video-link");
      if (button) window.removeVideoLink(button);
    });

    document.getElementById("historyList")?.addEventListener("click", (event) => {
      const button = event.target.closest("[data-history-index]");
      if (button) window.deleteHistoryItem(Number(button.dataset.historyIndex));
    });

    document.getElementById("videoUrlInput")?.addEventListener("input", (event) => {
      event.target.classList.remove("invalid");
      const message = document.getElementById("videoFormMessage");
      if (message) message.textContent = "";
    });
  }

  function initializePage() {
    initializeTheme();
    bindEvents();
    window.updateTimeRemoveButtons?.();
    window.updateVideoListState?.();
    window.loadHistory?.();
  }

  window.showToast = showToast;
  window.normalizeArabicDigits = normalizeArabicDigits;
  document.addEventListener("DOMContentLoaded", initializePage);
})();
