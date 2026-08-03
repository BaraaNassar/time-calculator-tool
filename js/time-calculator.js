(function () {
  "use strict";

  const UNIT_SECONDS = {
    days: 86400,
    hours: 3600,
    minutes: 60,
    seconds: 1
  };

  function normalizeDigits(value) {
    if (typeof window.normalizeArabicDigits === "function") {
      return window.normalizeArabicDigits(value);
    }
    return String(value ?? "").replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)));
  }

  function totalSecondsToParts(totalSeconds) {
    let remaining = Math.max(0, Math.floor(Number(totalSeconds) || 0));
    const days = Math.floor(remaining / UNIT_SECONDS.days);
    remaining %= UNIT_SECONDS.days;
    const hours = Math.floor(remaining / UNIT_SECONDS.hours);
    remaining %= UNIT_SECONDS.hours;
    const minutes = Math.floor(remaining / UNIT_SECONDS.minutes);
    const seconds = remaining % UNIT_SECONDS.minutes;
    return { days, hours, minutes, seconds };
  }

  function formatDuration(parts) {
    return `${parts.days} يوم - ${parts.hours} ساعة - ${parts.minutes} دقيقة - ${parts.seconds} ثانية`;
  }

  function durationPartsMarkup(parts) {
    const units = [
      [parts.days, "يوم"],
      [parts.hours, "ساعة"],
      [parts.minutes, "دقيقة"],
      [parts.seconds, "ثانية"]
    ];

    return units.map(([value, label]) => (
      `<div class="duration-part"><strong>${String(value)}</strong><span>${label}</span></div>`
    )).join("");
  }

  function makeTimeInput(unit, label) {
    const wrapper = document.createElement("label");
    const caption = document.createElement("span");
    caption.textContent = label;

    const input = document.createElement("input");
    input.className = "time-input";
    input.dataset.unit = unit;
    input.type = "text";
    input.inputMode = "numeric";
    input.pattern = "[0-9٠-٩]*";
    input.autocomplete = "off";
    input.setAttribute("aria-label", `عدد ${label}`);

    wrapper.append(caption, input);
    return wrapper;
  }

  function updateRemoveButtons() {
    const rows = document.querySelectorAll("#timeRows .time-row");
    rows.forEach((row) => {
      const button = row.querySelector(".remove-time-row");
      if (button) button.disabled = rows.length === 1;
    });
  }

  function addTimeRow() {
    const container = document.getElementById("timeRows");
    if (!container) return;

    const row = document.createElement("div");
    row.className = "time-row";
    row.dataset.row = "";
    row.append(
      makeTimeInput("days", "الأيام"),
      makeTimeInput("hours", "الساعات"),
      makeTimeInput("minutes", "الدقائق"),
      makeTimeInput("seconds", "الثواني")
    );

    const removeButton = document.createElement("button");
    removeButton.className = "icon-button remove-time-row";
    removeButton.type = "button";
    removeButton.title = "حذف الصف";
    removeButton.setAttribute("aria-label", "حذف هذا الصف");
    removeButton.textContent = "×";
    row.append(removeButton);

    container.append(row);
    updateRemoveButtons();
    row.querySelector("input")?.focus();
    container.scrollTo({ top: container.scrollHeight, behavior: "smooth" });
  }

  function removeTimeRow(button) {
    const row = button?.closest(".time-row");
    const rows = document.querySelectorAll("#timeRows .time-row");
    if (!row || rows.length <= 1) return;
    row.classList.add("removing");
    window.setTimeout(() => {
      row.remove();
      updateRemoveButtons();
    }, 210);
  }

  function readTimeRows() {
    let totalSeconds = 0;
    let hasInvalidInput = false;

    document.querySelectorAll("#timeRows .time-row").forEach((row) => {
      row.querySelectorAll(".time-input").forEach((input) => {
        input.classList.remove("invalid");
        const normalized = normalizeDigits(input.value).trim();
        const value = normalized === "" ? 0 : Number(normalized);
        const isInvalid = normalized !== "" && (!/^\d+$/.test(normalized) || !Number.isSafeInteger(value));
        if (isInvalid) {
          input.classList.add("invalid");
          hasInvalidInput = true;
          return;
        }
        totalSeconds += value * UNIT_SECONDS[input.dataset.unit];
      });
    });

    if (hasInvalidInput) throw new Error("استخدم أعدادًا صحيحة وموجبة في جميع الحقول.");
    return totalSeconds;
  }

  function displayTimeResult(parts, errorMessage = "") {
    const result = document.getElementById("timeResult");
    if (!result) return;

    if (errorMessage) {
      result.innerHTML = `
        <div class="result-meta"><span class="result-dot result-dot-blue"></span> مجموع المدد</div>
        <div class="result-placeholder">تعذّر الحساب</div>
        <p class="result-error">${errorMessage}</p>`;
    } else {
      result.innerHTML = `
        <div class="result-meta"><span class="result-dot result-dot-blue"></span> مجموع المدد</div>
        <div class="duration-parts">${durationPartsMarkup(parts)}</div>
        <p class="result-note">الإجمالي: ${formatDuration(parts)}</p>`;
    }

    result.classList.remove("result-updated");
    void result.offsetWidth;
    result.classList.add("result-updated");
  }

  function calculateTime() {
    try {
      const totalSeconds = readTimeRows();
      const parts = totalSecondsToParts(totalSeconds);
      displayTimeResult(parts);
      if (typeof window.saveToHistory === "function") {
        window.saveToHistory("مدد", formatDuration(parts));
      }
      return parts;
    } catch (error) {
      displayTimeResult(null, error.message);
      return null;
    }
  }

  window.TimeUtils = { totalSecondsToParts, formatDuration, durationPartsMarkup };
  window.addTimeRow = addTimeRow;
  window.removeTimeRow = removeTimeRow;
  window.calculateTime = calculateTime;
  window.displayTimeResult = displayTimeResult;
  window.updateTimeRemoveButtons = updateRemoveButtons;
})();
