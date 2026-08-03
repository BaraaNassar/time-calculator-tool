(function () {
  "use strict";

  const YOUTUBE_OEMBED_ENDPOINT = "https://www.youtube.com/oembed";
  const FACEBOOK_OEMBED_ENDPOINT = "https://graph.facebook.com/v17.0/oembed_video";
  const YOUTUBE_IFRAME_API = "https://www.youtube.com/iframe_api";
  const FACEBOOK_SDK = "https://connect.facebook.net/en_US/sdk.js#xfbml=1&version=v17.0";
  let videoSequence = 0;
  let youtubeApiPromise;
  let facebookSdkPromise;
  let facebookProbeQueue = Promise.resolve();

  function parseIsoDuration(value) {
    const match = String(value || "").match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i);
    if (!match) return null;
    return Math.round(
      (Number(match[1]) || 0) * 86400 +
      (Number(match[2]) || 0) * 3600 +
      (Number(match[3]) || 0) * 60 +
      (Number(match[4]) || 0)
    );
  }

  function parseClockDuration(value) {
    const normalized = String(value || "").trim();
    if (!/^\d+(?::\d{1,2}){1,2}$/.test(normalized)) return null;
    const parts = normalized.split(":").map(Number);
    if (parts.some((part) => !Number.isFinite(part)) || parts.slice(1).some((part) => part > 59)) return null;
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }

  function parseDurationValue(value) {
    if (typeof value === "string" && /^P/i.test(value.trim())) return parseIsoDuration(value);
    if (typeof value === "string" && value.includes(":")) return parseClockDuration(value);
    const seconds = Number(value);
    return Number.isFinite(seconds) && seconds >= 0 ? Math.round(seconds) : null;
  }

  function extractDurationFromOEmbed(payload) {
    const candidates = [
      payload?.duration,
      payload?.duration_seconds,
      payload?.video_duration,
      payload?.length,
      payload?.data?.duration
    ];
    for (const candidate of candidates) {
      if (candidate === undefined || candidate === null || candidate === "") continue;
      const seconds = parseDurationValue(candidate);
      if (seconds !== null) return seconds;
    }
    return null;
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
    let response;
    try {
      response = await fetch(url.toString(), { headers: { Accept: "application/json" } });
    } catch {
      throw new Error("تعذّر الوصول إلى خدمة oEmbed. تحقق من الاتصال بالإنترنت.");
    }
    let payload = {};
    try { payload = await response.json(); } catch { /* handled below */ }
    if (!response.ok) {
      const serviceMessage = payload?.error?.message || payload?.error?.errors?.[0]?.reason;
      throw new Error(serviceMessage || `تعذّر الاتصال بخدمة oEmbed (${response.status}).`);
    }
    return payload;
  }

  function loadYouTubeIframeApi() {
    if (window.YT?.Player) return Promise.resolve(window.YT);
    if (youtubeApiPromise) return youtubeApiPromise;

    youtubeApiPromise = new Promise((resolve, reject) => {
      const previousReady = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = function () {
        if (typeof previousReady === "function") previousReady();
        resolve(window.YT);
      };

      const existingScript = document.querySelector(`script[src="${YOUTUBE_IFRAME_API}"]`);
      if (existingScript) return;
      const script = document.createElement("script");
      script.src = YOUTUBE_IFRAME_API;
      script.async = true;
      script.onerror = () => {
        youtubeApiPromise = null;
        reject(new Error("تعذّر تحميل مشغّل YouTube لاستخراج المدة."));
      };
      document.head.append(script);
    });

    return youtubeApiPromise;
  }

  async function getYouTubePlayerDuration(videoId) {
    const YT = await loadYouTubeIframeApi();
    return new Promise((resolve, reject) => {
      const probe = document.createElement("div");
      probe.className = "duration-probe";
      probe.id = `youtube-duration-probe-${Date.now()}-${Math.random().toString(16).slice(2)}`;
      probe.setAttribute("aria-hidden", "true");
      document.body.append(probe);

      let player;
      let timer;
      let poller;
      let settled = false;

      const finish = (callback, value) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        window.clearInterval(poller);
        try { player?.destroy(); } catch { probe.remove(); }
        probe.remove();
        callback(value);
      };

      const playerVars = { playsinline: 1, controls: 0 };
      if (/^https?:$/.test(window.location.protocol)) playerVars.origin = window.location.origin;

      player = new YT.Player(probe.id, {
        width: "200",
        height: "200",
        videoId,
        playerVars,
        events: {
          onReady(event) {
            const readDuration = () => {
              const duration = Math.round(Number(event.target.getDuration()));
              if (Number.isFinite(duration) && duration > 0) finish(resolve, duration);
            };
            readDuration();
            poller = window.setInterval(readDuration, 250);
          },
          onError() {
            finish(reject, new Error("تعذّر على مشغّل YouTube قراءة مدة هذا الفيديو."));
          }
        }
      });

      timer = window.setTimeout(() => {
        finish(reject, new Error("استغرق استخراج مدة YouTube وقتًا أطول من المتوقع."));
      }, 12000);
    });
  }

  function loadFacebookSdk() {
    if (window.FB?.XFBML) return Promise.resolve(window.FB);
    if (facebookSdkPromise) return facebookSdkPromise;

    facebookSdkPromise = new Promise((resolve, reject) => {
      let checks = 0;
      const waitForSdk = () => {
        if (window.FB?.XFBML) {
          resolve(window.FB);
          return;
        }
        checks += 1;
        if (checks < 40) window.setTimeout(waitForSdk, 250);
        else {
          facebookSdkPromise = null;
          reject(new Error("تعذّر تهيئة مشغّل Facebook لاستخراج المدة."));
        }
      };

      const existingScript = document.querySelector("script[data-facebook-duration-sdk]");
      if (existingScript) {
        waitForSdk();
        return;
      }

      const script = document.createElement("script");
      script.src = FACEBOOK_SDK;
      script.async = true;
      script.defer = true;
      script.crossOrigin = "anonymous";
      script.dataset.facebookDurationSdk = "true";
      script.onload = waitForSdk;
      script.onerror = () => {
        facebookSdkPromise = null;
        reject(new Error("تعذّر تحميل مشغّل Facebook لاستخراج المدة."));
      };
      document.head.append(script);
    });

    return facebookSdkPromise;
  }

  async function getFacebookPlayerDuration(url) {
    const FB = await loadFacebookSdk();
    return new Promise((resolve, reject) => {
      const probe = document.createElement("div");
      probe.className = "duration-probe duration-probe-facebook";
      probe.setAttribute("aria-hidden", "true");

      const embed = document.createElement("div");
      embed.className = "fb-video";
      embed.dataset.href = url.toString();
      embed.dataset.width = "500";
      embed.dataset.showText = "false";
      probe.append(embed);
      document.body.append(probe);

      let player;
      let timer;
      let poller;
      let settled = false;

      const finish = (callback, value) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        window.clearInterval(poller);
        try { FB.Event.unsubscribe("xfbml.ready", handleReady); } catch { /* optional SDK cleanup */ }
        probe.remove();
        callback(value);
      };

      const readDuration = () => {
        let duration = 0;
        try { duration = Math.round(Number(player?.getDuration())); } catch { /* wait for metadata */ }
        if (Number.isFinite(duration) && duration > 0) finish(resolve, duration);
      };

      const handleReady = (message) => {
        if (message?.type !== "video" || !message.instance) return;
        player = message.instance;
        readDuration();
        poller = window.setInterval(readDuration, 250);
      };

      FB.Event.subscribe("xfbml.ready", handleReady);
      FB.XFBML.parse(probe);
      timer = window.setTimeout(() => {
        finish(reject, new Error("استجابة Facebook oEmbed لا توفر مدة قابلة للقراءة لهذا الفيديو."));
      }, 12000);
    });
  }

  function queueFacebookPlayerDuration(url) {
    const task = facebookProbeQueue.then(() => getFacebookPlayerDuration(url));
    facebookProbeQueue = task.catch(() => undefined);
    return task;
  }

  async function fetchYouTubeDuration(url) {
    const videoId = getYouTubeId(url);
    if (!videoId) throw new Error("تعذّر تحديد معرّف فيديو YouTube.");

    const endpoint = new URL(YOUTUBE_OEMBED_ENDPOINT);
    endpoint.searchParams.set("url", url.toString());
    endpoint.searchParams.set("format", "json");
    const payload = await fetchJson(endpoint);
    const oEmbedDuration = extractDurationFromOEmbed(payload);
    if (oEmbedDuration !== null) return oEmbedDuration;

    // YouTube oEmbed validates the video but normally omits its duration.
    // Read it from the keyless embedded player returned for the same video.
    return getYouTubePlayerDuration(videoId);
  }

  async function fetchFacebookDuration(url) {
    const endpoint = new URL(FACEBOOK_OEMBED_ENDPOINT);
    endpoint.searchParams.set("url", url.toString());
    const payload = await fetchJson(endpoint);
    const duration = extractDurationFromOEmbed(payload);
    if (duration !== null) return duration;

    // Facebook oEmbed commonly returns only embed markup. Its keyless embedded
    // player can expose getDuration(), so player probes are queued one at a time.
    return queueFacebookPlayerDuration(url);
  }

  async function fetchVideoDuration(rawUrl) {
    const url = normalizeUrl(rawUrl);
    const platform = getPlatform(url);
    try {
      if (platform === "youtube") return await fetchYouTubeDuration(url);
      if (platform === "facebook") return await fetchFacebookDuration(url);
    } catch (error) {
      if (platform === "facebook" && /access token|oauth|token/i.test(error.message)) {
        throw new Error("رفضت Facebook طلب oEmbed غير الموثق لهذا الرابط.");
      }
      throw error;
    }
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
        <div class="result-placeholder">0</div>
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
      displayVideoResult(null, { error: "لم نتمكن من جلب مدة أي رابط. راجع الرسائل الموضحة بجانب الروابط." });
      return null;
    }

    const parts = window.TimeUtils.totalSecondsToParts(totalSeconds);
    displayVideoResult(parts, { failed, succeeded });
    if (typeof window.saveToHistory === "function") {
      window.saveToHistory("فيديوهات", window.TimeUtils.formatDuration(parts));
    }
    return parts;
  }

  window.VideoUtils = { parseDurationValue, extractDurationFromOEmbed, getYouTubeId };
  window.addVideoLink = addVideoLink;
  window.removeVideoLink = removeVideoLink;
  window.fetchVideoDuration = fetchVideoDuration;
  window.calculateVideos = calculateVideos;
  window.displayVideoResult = displayVideoResult;
  window.updateVideoListState = updateVideoListState;
})();
