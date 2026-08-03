"use strict";

const YOUTUBE_API_BASE = "https://www.googleapis.com/youtube/v3";
const MAX_RESULTS_PER_REQUEST = 50;
const MAX_PLAYLIST_ITEMS = 1000;
const VIDEO_REQUEST_CONCURRENCY = 4;

function jsonResponse(statusCode, payload) {
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    },
    body: JSON.stringify(payload)
  };
}

function extractPlaylistId(playlistUrl) {
  if (typeof playlistUrl !== "string" || playlistUrl.length > 2048) {
    throw new Error("Invalid playlist URL");
  }

  let parsed;
  try {
    parsed = new URL(playlistUrl);
  } catch {
    throw new Error("Invalid playlist URL");
  }

  const hostname = parsed.hostname.replace(/^www\./, "").toLowerCase();
  const isYouTube = hostname === "youtube.com" || hostname === "m.youtube.com" || hostname === "music.youtube.com" || hostname === "youtu.be";
  if (!isYouTube) throw new Error("Only YouTube playlist URLs are supported");

  const playlistId = parsed.searchParams.get("list") || "";
  if (!/^[A-Za-z0-9_-]{10,100}$/.test(playlistId)) {
    throw new Error("Invalid playlist URL");
  }
  return playlistId;
}

function parseIsoDuration(value) {
  const match = String(value || "").match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i);
  if (!match) return 0;
  return Math.round(
    (Number(match[1]) || 0) * 86400 +
    (Number(match[2]) || 0) * 3600 +
    (Number(match[3]) || 0) * 60 +
    (Number(match[4]) || 0)
  );
}

async function youtubeRequest(path, parameters, apiKey) {
  const endpoint = new URL(`${YOUTUBE_API_BASE}/${path}`);
  Object.entries(parameters).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== "") {
      endpoint.searchParams.set(key, String(value));
    }
  });
  endpoint.searchParams.set("key", apiKey);

  const response = await fetch(endpoint, { headers: { Accept: "application/json" } });
  let payload = {};
  try { payload = await response.json(); } catch { /* handled below */ }
  if (!response.ok || payload.error) {
    const message = payload?.error?.message || `YouTube API request failed (${response.status})`;
    const error = new Error(message);
    error.statusCode = response.status >= 400 && response.status < 500 ? 400 : 502;
    throw error;
  }
  return payload;
}

async function fetchPlaylistVideoIds(playlistId, apiKey) {
  const videoIds = [];
  let pageToken = "";
  let reportedTotal = 0;

  do {
    const data = await youtubeRequest("playlistItems", {
      part: "contentDetails",
      maxResults: MAX_RESULTS_PER_REQUEST,
      playlistId,
      pageToken
    }, apiKey);

    reportedTotal = Number(data?.pageInfo?.totalResults) || reportedTotal;
    for (const item of data.items || []) {
      const videoId = item?.contentDetails?.videoId;
      if (videoId) videoIds.push(videoId);
    }

    if (videoIds.length > MAX_PLAYLIST_ITEMS || reportedTotal > MAX_PLAYLIST_ITEMS) {
      const error = new Error(`Playlist exceeds the ${MAX_PLAYLIST_ITEMS}-item safety limit`);
      error.statusCode = 413;
      throw error;
    }
    pageToken = data.nextPageToken || "";
  } while (pageToken);

  return { videoIds, reportedTotal };
}

function chunk(items, size) {
  const chunks = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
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

async function fetchDurationMap(videoIds, apiKey) {
  const uniqueIds = [...new Set(videoIds)];
  const batches = chunk(uniqueIds, MAX_RESULTS_PER_REQUEST);
  const batchResults = await mapWithConcurrency(batches, VIDEO_REQUEST_CONCURRENCY, async (ids) => {
    const data = await youtubeRequest("videos", {
      part: "contentDetails",
      id: ids.join(",")
    }, apiKey);
    return data.items || [];
  });

  const durations = new Map();
  batchResults.flat().forEach((video) => {
    if (video?.id && video?.contentDetails?.duration) {
      durations.set(video.id, parseIsoDuration(video.contentDetails.duration));
    }
  });
  return durations;
}

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") {
    return jsonResponse(405, { error: "Method Not Allowed" });
  }

  const apiKey = process.env.YOUTUBE_API_KEY;
  if (!apiKey) {
    return jsonResponse(500, { error: "Server configuration is missing YOUTUBE_API_KEY" });
  }

  try {
    let body;
    try {
      body = JSON.parse(event.body || "{}");
    } catch {
      return jsonResponse(400, { error: "Invalid JSON body" });
    }

    const playlistId = extractPlaylistId(body.playlistUrl);
    const { videoIds, reportedTotal } = await fetchPlaylistVideoIds(playlistId, apiKey);
    if (!videoIds.length) {
      return jsonResponse(200, {
        message: "Success",
        playlistId,
        totalSeconds: 0,
        totalMinutes: 0,
        totalVideos: reportedTotal,
        unavailableVideos: reportedTotal
      });
    }

    const durationMap = await fetchDurationMap(videoIds, apiKey);
    let totalSeconds = 0;
    let availableVideos = 0;
    let unavailableVideos = Math.max(0, reportedTotal - videoIds.length);
    videoIds.forEach((videoId) => {
      if (durationMap.has(videoId)) {
        totalSeconds += durationMap.get(videoId);
        availableVideos += 1;
      }
      else unavailableVideos += 1;
    });

    return jsonResponse(200, {
      message: "Success",
      playlistId,
      totalSeconds,
      totalMinutes: Number((totalSeconds / 60).toFixed(2)),
      totalVideos: Math.max(reportedTotal, videoIds.length),
      availableVideos,
      unavailableVideos
    });
  } catch (error) {
    return jsonResponse(error.statusCode || 500, { error: error.message || "Unexpected server error" });
  }
};

exports._test = { extractPlaylistId, parseIsoDuration, chunk };
