(function () {
  "use strict";

  const STORAGE_KEY = "timeCalculatorHistory";
  const MAX_ITEMS = 5;

  function toEnglishDigits(value) {
    return String(value ?? "")
      .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
      .replace(/[۰-۹]/g, (digit) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)));
  }

  function getHistory() {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
      return Array.isArray(parsed)
        ? parsed.slice(0, MAX_ITEMS).map((entry) => ({ ...entry, result: toEnglishDigits(entry.result) }))
        : [];
    } catch {
      return [];
    }
  }

  function setHistory(history) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(history.slice(0, MAX_ITEMS)));
      return true;
    } catch {
      return false;
    }
  }

  function formatDate(dateValue) {
    const date = new Date(dateValue);
    if (Number.isNaN(date.getTime())) return "تاريخ غير معروف";
    return new Intl.DateTimeFormat("ar-u-nu-latn", {
      dateStyle: "medium",
      timeStyle: "short"
    }).format(date);
  }

  function renderHistory(history) {
    const container = document.getElementById("historyList");
    const clearButton = document.getElementById("clearHistoryBtn");
    if (!container) return;
    container.replaceChildren();
    if (clearButton) clearButton.disabled = history.length === 0;

    if (!history.length) {
      const empty = document.createElement("div");
      empty.className = "history-empty";
      empty.textContent = "لا توجد عمليات محفوظة بعد. ستظهر آخر خمس نتائج هنا.";
      container.append(empty);
      return;
    }

    history.forEach((entry, index) => {
      const item = document.createElement("article");
      item.className = "history-item";
      item.dataset.type = entry.type;

      const typeIcon = document.createElement("span");
      typeIcon.className = "history-type";
      typeIcon.textContent = entry.type === "فيديوهات" ? "▶" : "⌛";
      typeIcon.setAttribute("aria-hidden", "true");

      const copy = document.createElement("div");
      copy.className = "history-copy";
      const title = document.createElement("strong");
      title.textContent = entry.type === "فيديوهات" ? "حساب روابط الفيديو" : "حساب مدد زمنية";
      const date = document.createElement("small");
      date.textContent = formatDate(entry.date);
      copy.append(title, date);

      const result = document.createElement("span");
      result.className = "history-result";
      result.textContent = toEnglishDigits(entry.result);

      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "icon-button history-delete";
      remove.dataset.historyIndex = String(index);
      remove.setAttribute("aria-label", "حذف هذه العملية من السجل");
      remove.title = "حذف العملية";
      remove.textContent = "×";

      item.append(typeIcon, copy, result, remove);
      container.append(item);
    });
  }

  function saveToHistory(type, result) {
    const history = getHistory();
    history.unshift({ type, result: toEnglishDigits(result), date: new Date().toISOString() });
    setHistory(history);
    loadHistory();
  }

  function loadHistory() {
    renderHistory(getHistory());
  }

  function clearHistory() {
    const history = getHistory();
    if (!history.length) return;
    const approved = typeof window.confirm !== "function" || window.confirm("هل تريد مسح سجل العمليات بالكامل؟");
    if (!approved) return;
    try { localStorage.removeItem(STORAGE_KEY); } catch { /* storage unavailable */ }
    loadHistory();
    window.showToast?.("تم مسح السجل.");
  }

  function deleteHistoryItem(index) {
    const history = getHistory();
    if (!Number.isInteger(index) || index < 0 || index >= history.length) return;
    history.splice(index, 1);
    setHistory(history);
    loadHistory();
  }

  window.saveToHistory = saveToHistory;
  window.loadHistory = loadHistory;
  window.clearHistory = clearHistory;
  window.deleteHistoryItem = deleteHistoryItem;
})();
