"use strict";

const PLAYLIST_API_ENDPOINT = "https://ytdl-apis.vercel.app/api/playlist";
const MAX_PLAYLIST_ITEMS = 5000;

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
  const isYouTube = ["youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be"].includes(hostname);
  if (!isYouTube) throw new Error("Only YouTube playlist URLs are supported");

  const playlistId = parsed.searchParams.get("list") || "";
  if (!/^[A-Za-z0-9_-]{10,100}$/.test(playlistId)) {
    throw new Error("Invalid playlist URL");
  }
  return playlistId;
}

function parseIsoDuration(value) {
  const match = String(value || "").trim().match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i);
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

function parseDuration(value) {
  if (value && typeof value === "object") {
    if (value.seconds !== undefined) return parseDuration(value.seconds);
    if (value.value !== undefined) return parseDuration(value.value);
  }

  if (typeof value === "string") {
    const normalized = value.trim();
    if (/^P/i.test(normalized)) return parseIsoDuration(normalized);
    if (normalized.includes(":")) return parseClockDuration(normalized);
  }

  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds >= 0 ? Math.round(seconds) : null;
}

function extractItems(payload) {
  if (Array.isArray(payload)) return payload;
  const candidates = [
    payload?.items,
    payload?.data?.items,
    payload?.data?.videos,
    payload?.data?.playlist?.items,
    payload?.data?.playlist?.videos,
    payload?.data,
    payload?.playlistItems,
    payload?.videos,
    payload?.playlist?.items,
    payload?.playlist?.videos,
    payload?.result?.items,
    payload?.result?.videos,
    payload?.result?.playlist?.items,
    payload?.result?.playlist?.videos,
    payload?.result
  ];
  return candidates.find(Array.isArray) || [];
}

function getItemDuration(item) {
  const contentDetails = item?.contentDetails || item?.ContentDetails || {};
  const candidates = [
    contentDetails.Duration,
    contentDetails.duration,
    item?.details?.Duration,
    item?.details?.duration,
    item?.Duration,
    item?.duration,
    item?.durationSeconds,
    item?.videoDetails?.lengthSeconds
  ];
  for (const candidate of candidates) {
    if (candidate === undefined || candidate === null || candidate === "") continue;
    const seconds = parseDuration(candidate);
    if (seconds !== null) return seconds;
  }
  return null;
}

async function fetchPlaylistItems(playlistId) {
  const endpoint = new URL(PLAYLIST_API_ENDPOINT);
  endpoint.searchParams.set("playlistId", playlistId);

  let response;
  try {
    response = await fetch(endpoint, { headers: { Accept: "application/json" } });
  } catch {
    const error = new Error("Unable to reach the playlist service");
    error.statusCode = 502;
    throw error;
  }

  let payload = {};
  try { payload = await response.json(); } catch { /* handled below */ }
  if (!response.ok) {
    const error = new Error(payload?.error?.message || payload?.error || `Playlist service failed (${response.status})`);
    error.statusCode = response.status === 429 ? 429 : 502;
    throw error;
  }
  if (payload?.error) {
    const error = new Error(payload.error?.message || String(payload.error));
    error.statusCode = 502;
    throw error;
  }
  return payload;
}

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") {
    return jsonResponse(405, { error: "Method Not Allowed" });
  }

  try {
    let body;
    try {
      body = JSON.parse(event.body || "{}");
    } catch {
      return jsonResponse(400, { error: "Invalid JSON body" });
    }

    const playlistId = extractPlaylistId(body.playlistUrl);
    const payload = await fetchPlaylistItems(playlistId);
    const items = extractItems(payload);

    if (!items.length) {
      throw Object.assign(new Error("The playlist service returned no items"), { statusCode: 502 });
    }
    if (items.length > MAX_PLAYLIST_ITEMS) {
      return jsonResponse(413, { error: `Playlist exceeds the ${MAX_PLAYLIST_ITEMS}-item safety limit` });
    }

    let totalSeconds = 0;
    let availableVideos = 0;
    let unavailableVideos = 0;
    items.forEach((item) => {
      const seconds = getItemDuration(item);
      if (seconds === null) unavailableVideos += 1;
      else {
        totalSeconds += seconds;
        availableVideos += 1;
      }
    });

    if (availableVideos === 0) {
      return jsonResponse(502, { error: "The playlist service returned no readable Duration values" });
    }

    return jsonResponse(200, {
      message: "Success",
      playlistId,
      totalSeconds,
      totalMinutes: Number((totalSeconds / 60).toFixed(2)),
      totalVideos: items.length,
      availableVideos,
      unavailableVideos
    });
  } catch (error) {
    return jsonResponse(error.statusCode || 500, { error: error.message || "Unexpected server error" });
  }
};

exports._test = { extractPlaylistId, parseIsoDuration, parseClockDuration, parseDuration, extractItems, getItemDuration };
