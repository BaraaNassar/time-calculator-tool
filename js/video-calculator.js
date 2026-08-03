(function () {
  "use strict";

  const YOUTUBE_OEMBED_ENDPOINT = "https://www.youtube.com/oembed";
  const YOUTUBE_IFRAME_API = "https://www.youtube.com/iframe_api";
  const PLAYLIST_CACHE_KEY = "timeCalculatorPlaylistCacheV2";
  const PLAYLIST_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
  const PLAYLIST_CACHE_MAX_ENTRIES = 30;
  const PLAYLIST_DURATION_CONCURRENCY = 4;
  const MAX_PLAYLIST_VIDEOS = 200;
  const playlistDetails = new Map();
  let videoSequence = 0;
  let youtubeApiPromise;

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
      throw new Error("أدخل رابط YouTube كاملًا وصحيحًا.");
    }
    if (!/^https?:$/.test(url.protocol)) throw new Error("يجب أن يبدأ الرابط بـ http أو https.");
    return url;
  }

  function isYouTubeHost(url) {
    const host = url.hostname.replace(/^www\./, "").toLowerCase();
    return ["youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be"].includes(host);
  }

  function getPlaylistId(url) {
    return isYouTubeHost(url) ? (url.searchParams.get("list") || "") : "";
  }

  function isYouTubePlaylist(url) {
    return Boolean(getPlaylistId(url));
  }

  function readPlaylistCache() {
    try {
      const parsed = JSON.parse(localStorage.getItem(PLAYLIST_CACHE_KEY) || "{}");
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  function writePlaylistCache(cache) {
    try {
      localStorage.setItem(PLAYLIST_CACHE_KEY, JSON.stringify(cache));
      return true;
    } catch {
      return false;
    }
  }

  function getCachedPlaylistResult(url) {
    const playlistId = getPlaylistId(url);
    if (!playlistId) return null;
    const cache = readPlaylistCache();
    const entry = cache[playlistId];
    const isValid = entry &&
      Number.isFinite(Number(entry.totalSeconds)) &&
      Number(entry.totalSeconds) >= 0 &&
      Number(entry.expiresAt) > Date.now();

    if (isValid) return { ...entry, totalSeconds: Math.round(Number(entry.totalSeconds)) };
    if (entry) {
      delete cache[playlistId];
      writePlaylistCache(cache);
    }
    return null;
  }

  function savePlaylistResultToCache(url, payload, totalSeconds) {
    const playlistId = getPlaylistId(url);
    if (!playlistId) return;
    const now = Date.now();
    const cache = readPlaylistCache();
    cache[playlistId] = {
      totalSeconds,
      totalMinutes: Number(payload.totalMinutes) || Number((totalSeconds / 60).toFixed(2)),
      totalVideos: Number(payload.totalVideos) || 0,
      unavailableVideos: Number(payload.unavailableVideos) || 0,
      cachedAt: now,
      expiresAt: now + PLAYLIST_CACHE_TTL_MS
    };

    const entries = Object.entries(cache)
      .sort((a, b) => Number(b[1]?.cachedAt || 0) - Number(a[1]?.cachedAt || 0))
      .slice(0, PLAYLIST_CACHE_MAX_ENTRIES);
    writePlaylistCache(Object.fromEntries(entries));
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

  function getLinkType(url) {
    if (!isYouTubeHost(url)) return "unknown";
    if (isYouTubePlaylist(url)) return "playlist";
    if (getYouTubeId(url)) return "video";
    return "unknown";
  }

  async function fetchJson(url, options = {}) {
    let response;
    try {
      response = await fetch(url.toString(), {
        ...options,
        headers: { Accept: "application/json", ...(options.headers || {}) }
      });
    } catch {
      throw new Error("تعذّر الوصول إلى الخدمة. تحقق من الاتصال بالإنترنت.");
    }

    let payload = {};
    try { payload = await response.json(); } catch { /* handled below */ }
    if (!response.ok) {
      throw new Error(payload?.error || `تعذّر إكمال الطلب (${response.status}).`);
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
            poller = window.setInterval(readDuration, 250);
            readDuration();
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

  async function getYouTubePlaylistVideoIds(playlistId) {
    const YT = await loadYouTubeIframeApi();
    return new Promise((resolve, reject) => {
      const probe = document.createElement("div");
      probe.className = "duration-probe";
      probe.id = `youtube-playlist-probe-${Date.now()}-${Math.random().toString(16).slice(2)}`;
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

      const readPlaylist = () => {
        let videoIds = [];
        try { videoIds = player?.getPlaylist?.() || []; } catch { /* wait until the list is cued */ }
        if (videoIds.length > MAX_PLAYLIST_VIDEOS) {
          finish(reject, new Error(`تتجاوز القائمة حد المتصفح البالغ ${MAX_PLAYLIST_VIDEOS} فيديو.`));
        } else if (videoIds.length > 0) {
          finish(resolve, videoIds.map(String));
        }
      };

      const playerVars = { playsinline: 1, controls: 0, listType: "playlist", list: playlistId };
      if (/^https?:$/.test(window.location.protocol)) playerVars.origin = window.location.origin;

      player = new YT.Player(probe.id, {
        width: "200",
        height: "200",
        playerVars,
        events: {
          onReady(event) {
            try {
              event.target.cuePlaylist({ listType: "playlist", list: playlistId, index: 0, startSeconds: 0 });
              poller = window.setInterval(readPlaylist, 250);
              readPlaylist();
            } catch {
              finish(reject, new Error("تعذّر تحميل قائمة تشغيل YouTube داخل المتصفح."));
            }
          },
          onStateChange(event) {
            if (event.data === YT.PlayerState.CUED) readPlaylist();
          },
          onError() {
            finish(reject, new Error("قائمة التشغيل خاصة أو غير متاحة للتضمين."));
          }
        }
      });

      timer = window.setTimeout(() => {
        finish(reject, new Error("استغرق تحميل قائمة التشغيل وقتًا أطول من المتوقع."));
      }, 15000);
    });
  }

  async function mapWithConcurrency(items, concurrency, mapper) {
    const results = new Array(items.length);
    let nextIndex = 0;

    async function worker() {
      while (nextIndex < items.length) {
        const currentIndex = nextIndex;
        nextIndex += 1;
        results[currentIndex] = await mapper(items[currentIndex], currentIndex);
      }
    }

    const workerCount = Math.min(concurrency, items.length);
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
    return results;
  }

  async function fetchSingleVideoDuration(url) {
    const videoId = getYouTubeId(url);
    if (!videoId) throw new Error("تعذّر تحديد معرّف فيديو YouTube.");

    const endpoint = new URL(YOUTUBE_OEMBED_ENDPOINT);
    endpoint.searchParams.set("url", url.toString());
    endpoint.searchParams.set("format", "json");
    const payload = await fetchJson(endpoint);
    const oEmbedDuration = extractDurationFromOEmbed(payload);
    if (oEmbedDuration !== null) return oEmbedDuration;
    return getYouTubePlayerDuration(videoId);
  }

  async function fetchPlaylistDuration(url) {
    const cached = getCachedPlaylistResult(url);
    if (cached) {
      playlistDetails.set(url.toString(), {
        totalVideos: Number(cached.totalVideos) || 0,
        unavailableVideos: Number(cached.unavailableVideos) || 0,
        cached: true
      });
      return cached.totalSeconds;
    }

    const playlistId = getPlaylistId(url);
    const videoIds = await getYouTubePlaylistVideoIds(playlistId);
    const durations = await mapWithConcurrency(videoIds, PLAYLIST_DURATION_CONCURRENCY, async (videoId) => {
      try {
        return await getYouTubePlayerDuration(videoId);
      } catch {
        return null;
      }
    });

    const availableDurations = durations.filter((duration) => Number.isFinite(duration));
    const seconds = availableDurations.reduce((total, duration) => total + duration, 0);
    const unavailableVideos = videoIds.length - availableDurations.length;
    if (!availableDurations.length) throw new Error("تعذّر قراءة مدة أي فيديو متاح داخل القائمة.");

    const payload = {
      totalSeconds: seconds,
      totalMinutes: Number((seconds / 60).toFixed(2)),
      totalVideos: videoIds.length,
      unavailableVideos
    };

    playlistDetails.set(url.toString(), {
      totalVideos: videoIds.length,
      unavailableVideos,
      cached: false
    });
    savePlaylistResultToCache(url, payload, seconds);
    return seconds;
  }

  async function fetchVideoDuration(rawUrl) {
    const url = normalizeUrl(rawUrl);
    const linkType = getLinkType(url);
    if (linkType === "playlist") return fetchPlaylistDuration(url);
    if (linkType === "video") return fetchSingleVideoDuration(url);
    throw new Error("الرابط غير مدعوم. استخدم رابط فيديو أو Playlist من YouTube.");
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
    countTarget.textContent = count === 0 ? "0 روابط" : count === 1 ? "رابط واحد" : count === 2 ? "رابطان" : `${count} روابط`;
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
    const input = document.getElementById("playlist-input");
    const value = String(rawUrl ?? input?.value ?? "").trim();
    setFormMessage();

    let url;
    let linkType;
    try {
      url = normalizeUrl(value);
      linkType = getLinkType(url);
      if (linkType === "unknown") throw new Error("ندعم روابط فيديوهات وقوائم تشغيل YouTube فقط.");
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
    item.dataset.linkType = linkType;
    item.dataset.linkId = String(++videoSequence);

    const badge = document.createElement("span");
    badge.className = "platform-badge";
    badge.textContent = linkType === "playlist" ? "☷" : "▶";
    badge.setAttribute("aria-hidden", "true");

    const copy = document.createElement("div");
    copy.className = "video-link-text";
    const title = document.createElement("strong");
    title.textContent = url.toString();
    const subtitle = document.createElement("small");
    subtitle.textContent = linkType === "playlist" ? "قائمة تشغيل YouTube" : "فيديو YouTube";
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
      playlistDetails.delete(item.dataset.url);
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
    const result = document.getElementById("result");
    if (!result) return;
    const { error = "", failed = 0, succeeded = 0 } = options;

    if (error) {
      result.innerHTML = `
        <div class="result-meta"><span class="result-dot result-dot-purple"></span> مجموع روابط YouTube</div>
        <div class="result-placeholder">0</div>
        <p class="result-error">${error}</p>`;
    } else {
      const warning = failed > 0 ? `<p class="result-warning">تم جمع ${succeeded} وتجاوز ${failed} لوجود أخطاء موضحة بجانب الروابط.</p>` : "";
      result.innerHTML = `
        <div class="result-meta"><span class="result-dot result-dot-purple"></span> مجموع روابط YouTube</div>
        <div class="duration-parts">${window.TimeUtils.durationPartsMarkup(parts)}</div>
        <p class="result-note">الإجمالي: ${window.TimeUtils.formatDuration(parts)}</p>
        ${warning}`;
    }

    result.classList.remove("result-updated");
    void result.offsetWidth;
    result.classList.add("result-updated");
  }

  async function calculateVideos() {
    const pendingInput = document.getElementById("playlist-input");
    if (pendingInput?.value.trim()) addVideoLink();

    const rows = getLinkRows();
    const button = document.getElementById("calculate-btn");
    if (!rows.length) {
      displayVideoResult(null, { error: "أضف رابط فيديو أو قائمة تشغيل واحدة على الأقل." });
      return null;
    }

    if (button) {
      button.disabled = true;
      button.innerHTML = "<span aria-hidden=\"true\">◌</span> جارٍ جلب المدد...";
    }
    rows.forEach((row) => setRowStatus(row, row.dataset.linkType === "playlist" ? "جارٍ حساب القائمة..." : "جارٍ الجلب...", "loading"));

    const results = await Promise.allSettled(rows.map((row) => fetchVideoDuration(row.dataset.url)));
    let totalSeconds = 0;
    let succeeded = 0;
    let failed = 0;

    results.forEach((result, index) => {
      const row = rows[index];
      if (result.status === "fulfilled") {
        succeeded += 1;
        totalSeconds += result.value;
        const parts = window.TimeUtils.totalSecondsToParts(result.value);
        const details = playlistDetails.get(row.dataset.url);
        const suffix = details
          ? ` · ${details.totalVideos} فيديو${details.unavailableVideos ? ` · ${details.unavailableVideos} غير متاح` : ""}${details.cached ? " · محفوظ" : ""}`
          : "";
        setRowStatus(row, `${window.TimeUtils.formatDuration(parts)}${suffix}`);
      } else {
        failed += 1;
        setRowStatus(row, result.reason?.message || "تعذّر جلب المدة", "error");
      }
    });

    if (button) {
      button.disabled = false;
      button.innerHTML = "<span aria-hidden=\"true\">∑</span> حساب المجموع";
    }

    if (succeeded === 0) {
      displayVideoResult(null, { error: "لم نتمكن من حساب أي رابط. راجع الرسائل الموضحة بجانب الروابط." });
      return null;
    }

    const parts = window.TimeUtils.totalSecondsToParts(totalSeconds);
    displayVideoResult(parts, { failed, succeeded });
    if (typeof window.saveToHistory === "function") {
      window.saveToHistory("فيديوهات", window.TimeUtils.formatDuration(parts));
    }
    return parts;
  }

  window.VideoUtils = {
    parseDurationValue,
    extractDurationFromOEmbed,
    getYouTubeId,
    getPlaylistId,
    isYouTubePlaylist,
    getYouTubePlaylistVideoIds,
    mapWithConcurrency,
    getCachedPlaylistResult,
    savePlaylistResultToCache
  };
  window.addVideoLink = addVideoLink;
  window.removeVideoLink = removeVideoLink;
  window.fetchVideoDuration = fetchVideoDuration;
  window.fetchPlaylistDuration = fetchPlaylistDuration;
  window.calculateVideos = calculateVideos;
  window.displayVideoResult = displayVideoResult;
  window.updateVideoListState = updateVideoListState;
})();
