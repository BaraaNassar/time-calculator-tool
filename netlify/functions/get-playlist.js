"use strict";

const YOUTUBE_API_BASE = "https://www.googleapis.com/youtube/v3";
const YOUTUBE_API_BATCH_SIZE = 50;

function jsonResult(payload, statusCode = 200, cacheVary = "") {
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  };

  // Cache successful playlist calculations on Netlify's shared CDN for 24 hours.
  // Browsers still rely on the existing localStorage cache in video-calculator.js.
  if (statusCode >= 200 && statusCode < 300 && cacheVary) {
    headers["Netlify-CDN-Cache-Control"] = "public, durable, s-maxage=86400";
    headers["Netlify-Vary"] = cacheVary;
  }

  return {
    statusCode,
    headers,
    body: JSON.stringify(payload)
  };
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
    // The status handling below will return a safe error message.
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

exports.handler = async function handler(event) {
  const method = event.httpMethod || "GET";
  if (method !== "GET") {
    return jsonResult({ error: "الطريقة غير مدعومة." }, 405);
  }

  const apiKey = process.env.YOUTUBE_API_KEY;
  if (!apiKey) {
    return jsonResult({ error: "مفتاح YouTube API غير مضبوط على الخادم." }, 500);
  }

  const playlistId = String(event.queryStringParameters?.playlistId || "").trim();
  if (!/^[A-Za-z0-9_-]{10,100}$/.test(playlistId)) {
    return jsonResult({ error: "أرسل Playlist ID صحيحًا من YouTube." }, 400);
  }

  try {
    const videoIds = await getPlaylistVideoIds(playlistId, apiKey);
    if (!videoIds.length) {
      return jsonResult({ error: "قائمة التشغيل فارغة أو لا تحتوي فيديوهات متاحة." }, 404);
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
      return jsonResult({ error: "تعذّر قراءة مدة أي فيديو متاح داخل القائمة." }, 422);
    }

    return jsonResult({
      totalSeconds,
      totalMinutes: Number((totalSeconds / 60).toFixed(2)),
      totalVideos: videoIds.length,
      unavailableVideos
    }, 200, "query=playlistId");
  } catch (error) {
    if (error?.message === "YOUTUBE_UNREACHABLE") {
      return jsonResult({ error: "تعذّر الوصول إلى YouTube حاليًا. حاول مرة أخرى." }, 502);
    }

    if (error?.message === "YOUTUBE_API_ERROR") {
      if (error.status === 404 || error.reason === "playlistNotFound") {
        return jsonResult({ error: "قائمة التشغيل غير موجودة أو غير متاحة." }, 404);
      }
      if (error.status === 403) {
        return jsonResult({ error: "تعذّر الوصول إلى قائمة التشغيل أو تم رفض طلب YouTube API." }, 403);
      }
      return jsonResult({ error: "تعذّر جلب بيانات قائمة التشغيل من YouTube." }, 502);
    }

    console.error("get-playlist failed:", error?.message || error);
    return jsonResult({ error: "حدث خطأ أثناء حساب مدة قائمة التشغيل." }, 500);
  }
};
