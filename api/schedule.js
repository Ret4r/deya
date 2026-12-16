const TARGET_URL = process.env.ZTOE_SEARCH_URL || "https://www.ztoe.com.ua/unhooking-search.php";
const DEFAULT_QUEUE = process.env.ZHYTOMYR_QUEUE || "6.1";
const REM_ID = process.env.ZTOE_REM_ID || "9";
const NASPUNKT_ID = process.env.ZTOE_NASPUNKT_ID || "17104";

function decodeHtml(text) {
  return text
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;/g, " ")
    .replace(/&ndash;|&mdash;|&#8211;|&#8212;/g, "-");
}

function timeFromHalfHour(index) {
  const totalMinutes = index * 30;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return hours === 24
    ? "24:00"
    : `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

function findQueueRow(html, queue) {
  const rows = [...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)];
  for (const match of rows) {
    const row = match[1];
    if (row.includes(`>${queue}<`) || row.includes(`>${queue}</b>`)) {
      return row;
    }
  }

  const pidchergaId = queue.split(".")[0] === "6" && queue === "6.1"
    ? "11"
    : queue;
  for (const match of rows) {
    if (match[1].includes(`pidcherga_id=${pidchergaId}`)) {
      return match[1];
    }
  }
  return null;
}

function extractIntervals(html, queue) {
  const row = findQueueRow(html, queue);
  if (!row) return [];

  const cells = [...row.matchAll(/<td\b[^>]*style\s*=\s*"([^"]*)"[^>]*>([\s\S]*?)<\/td>/gi)];
  const states = [];

  for (const cell of cells) {
    const style = cell[1].toLowerCase();
    const background = style.match(/background\s*:\s*([^;\s]+)/);
    if (!background) continue;
    const color = background[1].replace(/["']/g, "");
    if (color === "#ffffff" || color === "#fff" || color === "white") continue;

    states.push({ index: states.length, outage: true });
  }

  if (states.length !== 48) {
    const correctedStates = [];
    for (let index = 0; index < 48; index++) {
      correctedStates[index] = false;
    }
    for (const cell of cells) {
      const style = cell[1].toLowerCase();
      const background = style.match(/background\s*:\s*([^;\s]+)/);
      if (!background) continue;
      const color = background[1].replace(/["']/g, "");
      if (color !== "#ffffff" && color !== "#fff" && color !== "white") {
        const position = cells.indexOf(cell);
        const scheduleIndex = position;
        if (scheduleIndex >= 0 && scheduleIndex < 48) correctedStates[scheduleIndex] = true;
      }
    }

    const intervals = [];
    let start = null;
    for (let index = 0; index <= 48; index++) {
      if (index < 48 && correctedStates[index] && start === null) start = index;
      if (index === 48 || (!correctedStates[index] && start !== null)) {
        intervals.push([timeFromHalfHour(start), timeFromHalfHour(index)]);
        start = null;
      }
    }
    return intervals;
  }

  const intervals = [];
  let start = null;
  for (let index = 0; index <= 48; index++) {
    if (index < 48 && states[index]?.outage && start === null) start = index;
    if (index === 48 || (index < 48 && !states[index]?.outage && start !== null)) {
      intervals.push([timeFromHalfHour(start), timeFromHalfHour(index)]);
      start = null;
    }
  }
  return intervals;
}

function normalizeOneDayIntervals(intervals) {
  const parsed = intervals
    .map(([start, end]) => {
      const startMatch = /^([01]?\d|2[0-4]):([0-5]\d)$/.exec(String(start));
      const endMatch = /^([01]?\d|2[0-4]):([0-5]\d)$/.exec(String(end));
      if (!startMatch || !endMatch) return null;

      const startHour = Number(startMatch[1]);
      const endHour = Number(endMatch[1]);
      const startMinute = Number(startMatch[2]);
      const endMinute = Number(endMatch[2]);
      const startMinutes = Math.max(0, Math.min(1440, startHour * 60 + startMinute));
      const endMinutes =
        endHour === 24
          ? 1440
          : Math.max(0, Math.min(1440, endHour * 60 + endMinute));
      return endMinutes > startMinutes
        ? [startMinutes, endMinutes]
        : null;
    })
    .filter(Boolean)
    .sort((a, b) => a[0] - b[0]);

  const merged = [];
  for (const interval of parsed) {
    const previous = merged[merged.length - 1];
    if (previous && interval[0] <= previous[1]) {
      previous[1] = Math.max(previous[1], interval[1]);
    } else {
      merged.push([...interval]);
    }
  }

  return merged.map(([start, end]) => [
    `${String(Math.floor(start / 60)).padStart(2, "0")}:${String(start % 60).padStart(2, "0")}`,
    end === 1440
      ? "24:00"
      : `${String(Math.floor(end / 60)).padStart(2, "0")}:${String(end % 60).padStart(2, "0")}`,
  ]);
}

export default async function handler(req, res) {
  if (req.method === "OPTIONS") return res.status(200).end();

  const queue = String(req.query?.queue || DEFAULT_QUEUE);
  try {
    const form = new URLSearchParams({
      rem_id: req.query?.rem_id || REM_ID,
      naspunkt_id: req.query?.naspunkt_id || NASPUNKT_ID,
    });

    const response = await fetch(TARGET_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "Accept": "text/html,*/*",
        "Accept-Language": "uk-UA,uk;q=0.9",
        "User-Agent": "Mozilla/5.0",
      },
      body: form.toString(),
      cache: "no-store",
    });

    if (!response.ok) throw new Error(`ZTOE HTTP ${response.status}`);

    const bytes = await response.arrayBuffer();
    let html;
    try {
      html = new TextDecoder("windows-1251").decode(bytes);
    } catch {
      html = new TextDecoder("utf-8").decode(bytes);
    }
    html = decodeHtml(html);
    const offIntervals = normalizeOneDayIntervals(extractIntervals(html, queue));

    return res.status(200).json({
      source: "ztoe.com.ua",
      city: "Лугини",
      queue,
      offIntervals,
      foundCount: offIntervals.length,
      date: html.match(/<b[^>]*>(\d{2}\.\d{2}\.\d{4})<\/b>/)?.[1] || null,
    });
  } catch (err) {
    return res.status(200).json({
      source: "ztoe.com.ua",
      city: "Лугини",
      queue,
      offIntervals: [],
      foundCount: 0,
      error: err.message,
    });
  }
}
