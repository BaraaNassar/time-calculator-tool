"use strict";

const YOUTUBE_API_BASE = "https://www.googleapis.com/youtube/v3";
const YOUTUBE_API_BATCH_SIZE = 50;

function jsonResponse(payload, status = 200, cacheVary = "") {
  const headers = {
    // Keep browsers from maintaining a second HTTP cache. The existing
    // localStorage playlist cache in video-calculator.js remains in control.
    "Cache-Control": "no-store"
  };

  // Successful playlist results are shared across visitors for 24 hours on
  // Netlify's CDN. `durable` lets edge nodes reuse one shared cached result,
  // which reduces both Function invocations and YouTube Data API requests.
  if (status >= 200 && status < 300 && cacheVary) {
    headers["Netlify-CDN-Cache-Control"] = "public, durable, s-maxage=86400";
    headers["Netlify-Vary"] = cacheVary;
  }

  return Response.json(payload, { status, headers });
}

function parseIsoDuration(value) {
  const match = String(value || "").match(
    /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i
  );
  if (!match) return null;

  return Math.round(
    (Number(match[1]) || 0) * 86400 +
    (Number(match[2]) || 0) * 3600 +
    (Number(match[3]) || 0) * 60 +
    (Number(match[4]) || 0)
  );
}

function isYouTubeHost(url) {
  const host = url.hostname.replace(/^www\./, "").toLowerCase();
  return ["youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be"].includes(host);
}

function getPlaylistId(rawUrl) {
  let url;
  try {
    url = new URL(String(rawUrl || "").trim());
  } catch {
    return "";
  }

  if (!/^https?:$/.test(url.protocol) || !isYouTubeHost(url)) return "";
  return url.searchParams.get("list") || "";
}

function chunk(items, size) {
  const chunks = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

async function fetchYouTubeJson(endpoint, params, apiKey) {
  const url = new URL(`${YOUTUBE_API_BASE}/${endpoint}`);
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== "") {
      url.searchParams.set(key, String(value));
    }
  });
  url.searchParams.set("key", apiKey);

  let response;
  try {
    response = await fetch(url);
  } catch {
    throw new Error("YOUTUBE_UNREACHABLE");
  }

  let payload = {};
  try {
    payload = await response.json();
  } catch {
    // Handled by the status check below.
  }

  if (!response.ok) {
    const error = new Error("YOUTUBE_API_ERROR");
    error.status = response.status;
    error.reason = payload?.error?.errors?.[0]?.reason || "";
    throw error;
  }

  return payload;
}

async function getPlaylistVideoIds(playlistId, apiKey) {
  const videoIds = [];
  let pageToken = "";

  do {
    const payload = await fetchYouTubeJson("playlistItems", {
      part: "contentDetails",
      playlistId,
      maxResults: YOUTUBE_API_BATCH_SIZE,
      pageToken
    }, apiKey);

    for (const item of payload.items || []) {
      const videoId = item?.contentDetails?.videoId;
      if (videoId) videoIds.push(String(videoId));
    }

    pageToken = payload.nextPageToken || "";
  } while (pageToken);

  return videoIds;
}

async function getVideoDurations(videoIds, apiKey) {
  const durationById = new Map();
  const uniqueIds = [...new Set(videoIds)];
  const batches = chunk(uniqueIds, YOUTUBE_API_BATCH_SIZE);

  const responses = await Promise.all(
    batches.map((ids) => fetchYouTubeJson("videos", {
      part: "contentDetails",
      id: ids.join(",")
    }, apiKey))
  );

  for (const payload of responses) {
    for (const item of payload.items || []) {
      const seconds = parseIsoDuration(item?.contentDetails?.duration);
      if (item?.id && seconds !== null) {
        durationById.set(String(item.id), seconds);
      }
    }
  }

  return durationById;
}

async function handleRequest(request) {
  if (request.method !== "GET") {
    return jsonResponse({ error: "الطريقة غير مدعومة." }, 405);
  }

  const apiKey = process.env.YOUTUBE_API_KEY;
  if (!apiKey) {
    return jsonResponse({ error: "مفتاح YouTube API غير مضبوط على الخادم." }, 500);
  }

  const requestUrl = new URL(request.url);
  const directPlaylistId = (requestUrl.searchParams.get("playlistId") || "").trim();
  const playlistUrl = requestUrl.searchParams.get("url") || "";
  const playlistId = directPlaylistId || getPlaylistId(playlistUrl);
  const hasValidPlaylistId = /^[A-Za-z0-9_-]{10,100}$/.test(playlistId);

  if (!hasValidPlaylistId) {
    return jsonResponse({ error: "أرسل رابط Playlist صحيحًا من YouTube." }, 400);
  }

  // New frontend requests use only playlistId, so equivalent YouTube URL forms
  // share the same cache entry. `url` remains supported for backwards compatibility.
  const cacheVary = directPlaylistId ? "query=playlistId" : "query=url";

  try {
    const videoIds = await getPlaylistVideoIds(playlistId, apiKey);
    if (!videoIds.length) {
      return jsonResponse({ error: "قائمة التشغيل فارغة أو لا تحتوي فيديوهات متاحة." }, 404);
    }

    const durationById = await getVideoDurations(videoIds, apiKey);
    let totalSeconds = 0;
    let unavailableVideos = 0;

    for (const videoId of videoIds) {
      const seconds = durationById.get(videoId);
      if (Number.isFinite(seconds)) {
        totalSeconds += seconds;
      } else {
        unavailableVideos += 1;
      }
    }

    if (unavailableVideos === videoIds.length) {
      return jsonResponse({ error: "تعذّر قراءة مدة أي فيديو متاح داخل القائمة." }, 422);
    }

    return jsonResponse({
      totalSeconds,
      totalMinutes: Number((totalSeconds / 60).toFixed(2)),
      totalVideos: videoIds.length,
      unavailableVideos
    }, 200, cacheVary);
  } catch (error) {
    if (error?.message === "YOUTUBE_UNREACHABLE") {
      return jsonResponse({ error: "تعذّر الوصول إلى YouTube حاليًا. حاول مرة أخرى." }, 502);
    }

    if (error?.message === "YOUTUBE_API_ERROR") {
      if (error.status === 404 || error.reason === "playlistNotFound") {
        return jsonResponse({ error: "قائمة التشغيل غير موجودة أو غير متاحة." }, 404);
      }
      if (error.status === 403) {
        return jsonResponse({ error: "تعذّر الوصول إلى قائمة التشغيل أو تم رفض طلب YouTube API." }, 403);
      }
      return jsonResponse({ error: "تعذّر جلب بيانات قائمة التشغيل من YouTube." }, 502);
    }

    console.error("get-playlist failed:", error?.message || error);
    return jsonResponse({ error: "حدث خطأ أثناء حساب مدة قائمة التشغيل." }, 500);
  }
}

module.exports = {
  config: {
    path: "/api/get-playlist",
    method: "GET"
  },
  fetch: handleRequest
};
