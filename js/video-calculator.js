(function () {
  "use strict";

  const FACEBOOK_OEMBED_ENDPOINT = "https://graph.facebook.com/v17.0/oembed_video";
  let videoSequence = 0;

  function parseIsoDuration(value) {
    const match = String(value || "").match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i);
    if (!match) throw new Error("صيغة مدة الفيديو غير معروفة.");
    return Math.round(
      (Number(match[1]) || 0) * 86400 +
      (Number(match[2]) || 0) * 3600 +
      (Number(match[3]) || 0) * 60 +
      (Number(match[4]) || 0)
    );
  }

  function normalizeUrl(rawUrl) {
    let url;
    try {
      url = new URL(String(rawUrl || "").trim());
    } catch {
      throw new Error("أدخل رابطًا كاملًا وصحيحًا.");
    }
    if (!/^https?:$/.test(url.protocol)) throw new Error("يجب أن يبدأ الرابط بـ http أو https.");
    return url;
  }

  function getYouTubeId(url) {
    const host = url.hostname.replace(/^www\./, "").toLowerCase();
    if (host === "youtu.be") return url.pathname.split("/").filter(Boolean)[0] || "";
    if (["youtube.com", "m.youtube.com", "music.youtube.com"].includes(host)) {
      if (url.pathname === "/watch") return url.searchParams.get("v") || "";
      const parts = url.pathname.split("/").filter(Boolean);
      if (["shorts", "embed", "live"].includes(parts[0])) return parts[1] || "";
    }
    return "";
  }

  function getPlatform(url) {
    if (getYouTubeId(url)) return "youtube";
    const host = url.hostname.replace(/^www\./, "").toLowerCase();
    if (host === "facebook.com" || host === "fb.watch" || host.endsWith(".facebook.com")) return "facebook";
    return "unknown";
  }

  async function fetchJson(url) {
    const response = await fetch(url.toString(), { headers: { Accept: "application/json" } });
    let payload = {};
    try { payload = await response.json(); } catch { /* handled below */ }
    if (!response.ok) {
      const serviceMessage = payload?.error?.message || payload?.error?.errors?.[0]?.reason;
      throw new Error(serviceMessage || `تعذّر الاتصال بالخدمة (${response.status}).`);
    }
    return payload;
  }

  async function fetchYouTubeDuration(url) {
    const videoId = getYouTubeId(url);
    const apiKey = document.getElementById("youtubeApiKey")?.value.trim();
    if (!videoId) throw new Error("تعذّر تحديد معرّف فيديو YouTube.");
    if (!apiKey) throw new Error("أدخل YouTube API Key أولًا.");

    const endpoint = new URL("https://www.googleapis.com/youtube/v3/videos");
    endpoint.searchParams.set("part", "contentDetails");
    endpoint.searchParams.set("id", videoId);
    endpoint.searchParams.set("key", apiKey);
    const payload = await fetchJson(endpoint);
    const duration = payload?.items?.[0]?.contentDetails?.duration;
    if (!duration) throw new Error("الفيديو غير موجود أو غير متاح بهذا المفتاح.");
    return parseIsoDuration(duration);
  }

  async function fetchFacebookDuration(url) {
    const accessToken = document.getElementById("facebookAccessToken")?.value.trim();
    if (!accessToken) throw new Error("أدخل Facebook Access Token أولًا.");

    const endpoint = new URL(FACEBOOK_OEMBED_ENDPOINT);
    endpoint.searchParams.set("url", url.toString());
    endpoint.searchParams.set("access_token", accessToken);
    const payload = await fetchJson(endpoint);
    const duration = payload?.duration ?? payload?.length ?? payload?.data?.duration;
    if (duration === undefined || duration === null) {
      throw new Error("لم تُرجع خدمة Facebook oEmbed مدة هذا الفيديو.");
    }
    if (typeof duration === "string" && /^P/i.test(duration)) return parseIsoDuration(duration);
    const seconds = Number(duration);
    if (!Number.isFinite(seconds) || seconds < 0) throw new Error("مدة Facebook المسترجعة غير صالحة.");
    return Math.round(seconds);
  }

  async function fetchVideoDuration(rawUrl) {
    const url = normalizeUrl(rawUrl);
    const platform = getPlatform(url);
    if (platform === "youtube") return fetchYouTubeDuration(url);
    if (platform === "facebook") return fetchFacebookDuration(url);
    throw new Error("الرابط غير مدعوم. استخدم YouTube أو Facebook.");
  }

  function setFormMessage(message = "") {
    const target = document.getElementById("videoFormMessage");
    if (target) target.textContent = message;
  }

  function getLinkRows() {
    return [...document.querySelectorAll("#videoLinks .video-link-item")];
  }

  function updateVideoListState() {
    const container = document.getElementById("videoLinks");
    const countTarget = document.getElementById("linksCount");
    if (!container || !countTarget) return;
    const count = getLinkRows().length;
    const labels = count === 0 ? "0 روابط" : count === 1 ? "رابط واحد" : count === 2 ? "رابطان" : `${count} روابط`;
    countTarget.textContent = labels;
    let empty = document.getElementById("videoEmptyState");
    if (count === 0 && !empty) {
      empty = document.createElement("div");
      empty.id = "videoEmptyState";
      empty.className = "empty-list";
      empty.innerHTML = "<span aria-hidden=\"true\">◌</span><p>لم تُضف روابط بعد</p>";
      container.append(empty);
    } else if (count > 0) {
      empty?.remove();
    }
  }

  function addVideoLink(rawUrl) {
    const input = document.getElementById("videoUrlInput");
    const value = String(rawUrl ?? input?.value ?? "").trim();
    setFormMessage();

    let url;
    let platform;
    try {
      url = normalizeUrl(value);
      platform = getPlatform(url);
      if (platform === "unknown") throw new Error("ندعم حاليًا روابط YouTube وFacebook فقط.");
    } catch (error) {
      setFormMessage(error.message);
      input?.classList.add("invalid");
      input?.focus();
      return false;
    }

    input?.classList.remove("invalid");
    const container = document.getElementById("videoLinks");
    if (!container) return false;
    document.getElementById("videoEmptyState")?.remove();

    const item = document.createElement("div");
    item.className = "video-link-item";
    item.dataset.url = url.toString();
    item.dataset.platform = platform;
    item.dataset.linkId = String(++videoSequence);

    const badge = document.createElement("span");
    badge.className = "platform-badge";
    badge.textContent = platform === "youtube" ? "▶" : "f";
    badge.setAttribute("aria-hidden", "true");

    const copy = document.createElement("div");
    copy.className = "video-link-text";
    const title = document.createElement("strong");
    title.textContent = url.toString();
    const subtitle = document.createElement("small");
    subtitle.textContent = platform === "youtube" ? "YouTube" : "Facebook";
    copy.append(title, subtitle);

    const duration = document.createElement("span");
    duration.className = "link-duration";
    duration.textContent = "بانتظار الحساب";

    const remove = document.createElement("button");
    remove.className = "icon-button remove-video-link";
    remove.type = "button";
    remove.title = "حذف الرابط";
    remove.setAttribute("aria-label", "حذف هذا الرابط");
    remove.textContent = "×";

    item.append(badge, copy, duration, remove);
    container.append(item);
    if (input) input.value = "";
    updateVideoListState();
    return true;
  }

  function removeVideoLink(button) {
    const item = button?.closest(".video-link-item");
    if (!item) return;
    item.classList.add("removing");
    window.setTimeout(() => {
      item.remove();
      updateVideoListState();
    }, 210);
  }

  function setRowStatus(row, message, state = "") {
    const target = row.querySelector(".link-duration");
    if (!target) return;
    target.className = `link-duration${state ? ` ${state}` : ""}`;
    target.textContent = message;
  }

  function displayVideoResult(parts, options = {}) {
    const result = document.getElementById("videoResult");
    if (!result) return;
    const { error = "", failed = 0, succeeded = 0 } = options;

    if (error) {
      result.innerHTML = `
        <div class="result-meta"><span class="result-dot result-dot-purple"></span> مجموع الفيديوهات</div>
        <div class="result-placeholder">تعذّر الحساب</div>
        <p class="result-error">${error}</p>`;
    } else {
      const warning = failed > 0 ? `<p class="result-warning">تم جمع ${succeeded} وتجاوز ${failed} لوجود أخطاء موضحة بجانب الروابط.</p>` : "";
      result.innerHTML = `
        <div class="result-meta"><span class="result-dot result-dot-purple"></span> مجموع الفيديوهات</div>
        <div class="duration-parts">${window.TimeUtils.durationPartsMarkup(parts)}</div>
        <p class="result-note">الإجمالي: ${window.TimeUtils.formatDuration(parts)}</p>
        ${warning}`;
    }

    result.classList.remove("result-updated");
    void result.offsetWidth;
    result.classList.add("result-updated");
  }

  async function calculateVideos() {
    const rows = getLinkRows();
    const button = document.getElementById("calculateVideosBtn");
    if (!rows.length) {
      displayVideoResult(null, { error: "أضف رابط فيديو واحدًا على الأقل." });
      return null;
    }

    if (button) {
      button.disabled = true;
      button.innerHTML = "<span aria-hidden=\"true\">◌</span> جارٍ جلب المدد...";
    }
    rows.forEach((row) => setRowStatus(row, "جارٍ الجلب...", "loading"));

    const results = await Promise.allSettled(rows.map((row) => fetchVideoDuration(row.dataset.url)));
    let totalSeconds = 0;
    let succeeded = 0;
    let failed = 0;

    results.forEach((result, index) => {
      if (result.status === "fulfilled") {
        succeeded += 1;
        totalSeconds += result.value;
        const parts = window.TimeUtils.totalSecondsToParts(result.value);
        setRowStatus(rows[index], window.TimeUtils.formatDuration(parts));
      } else {
        failed += 1;
        setRowStatus(rows[index], result.reason?.message || "تعذّر جلب المدة", "error");
      }
    });

    if (button) {
      button.disabled = false;
      button.innerHTML = "<span aria-hidden=\"true\">∑</span> حساب المجموع";
    }

    if (succeeded === 0) {
      displayVideoResult(null, { error: "لم نتمكن من جلب مدة أي رابط. راجع المفاتيح والرسائل بجانب الروابط." });
      return null;
    }

    const parts = window.TimeUtils.totalSecondsToParts(totalSeconds);
    displayVideoResult(parts, { failed, succeeded });
    if (typeof window.saveToHistory === "function") {
      window.saveToHistory("فيديوهات", window.TimeUtils.formatDuration(parts));
    }
    return parts;
  }

  window.addVideoLink = addVideoLink;
  window.removeVideoLink = removeVideoLink;
  window.fetchVideoDuration = fetchVideoDuration;
  window.calculateVideos = calculateVideos;
  window.displayVideoResult = displayVideoResult;
  window.updateVideoListState = updateVideoListState;
})();
