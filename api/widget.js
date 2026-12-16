// api/widget.js
const DEYE_BASE_URL = process.env.DEYE_BASE_URL || "https://eu1-developer.deyecloud.com";
const TIMEZONE = "Europe/Kyiv";
const CACHE_TTL_MS = 60 * 1000;

let memoryCache = {
  payload: null,
  expiresAt: 0,
  token: null,
  tokenExpiresAt: 0,
  lastSchedule: null,
};

function getKyivNowParts(date = new Date()) {
  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone: TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

  const parts = Object.fromEntries(
    formatter.formatToParts(date).map((p) => [p.type, p.value])
  );

  const hour = Number(parts.hour === "24" ? 0 : parts.hour);
  const minute = Number(parts.minute);
  const hhmm = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  const minutesOfDay = hour * 60 + minute;

  return {
    dateStr: `${parts.year}-${parts.month}-${parts.day}`,
    hhmm,
    minutesOfDay,
  };
}

function formatTimeFromTimestamp(ts) {
  if (!ts) return null;
  const ms = Number(ts) > 1e12 ? Number(ts) : Number(ts) * 1000;
  if (!Number.isFinite(ms)) return null;
  return getKyivNowParts(new Date(ms)).hhmm;
}

function parseMinutes(hhmm) {
  const [h, m] = String(hhmm).split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  return h * 60 + m;
}

function formatDurationUkrainian(totalMinutes) {
  const mins = Math.max(0, Math.round(totalMinutes));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h > 0 && m > 0) return `через ${h} год ${m} хв`;
  if (h > 0) return `через ${h} год`;
  return `через ${m} хв`;
}

function findMetric(dataList, keys) {
  if (!Array.isArray(dataList)) return null;
  const normalizedKeys = keys.map((k) => k.toLowerCase());
  for (const item of dataList) {
    const key = String(item.key || item.name || item.title || item.code || "").toLowerCase();
    if (normalizedKeys.includes(key)) {
      const num = Number(item.value);
      return Number.isFinite(num) ? num : item.value;
    }
  }
  return null;
}

async function getDeyeToken() {
  const now = Date.now();
  if (memoryCache.token && now < memoryCache.tokenExpiresAt) {
    return memoryCache.token;
  }

  const { DEYE_APP_ID, DEYE_APP_SECRET, DEYE_EMAIL, DEYE_PASSWORD, DEYE_COMPANY_ID } = process.env;
  if (!DEYE_APP_ID || !DEYE_APP_SECRET || !DEYE_EMAIL || !DEYE_PASSWORD) {
    return null;
  }

  const body = {
    appSecret: DEYE_APP_SECRET,
    email: DEYE_EMAIL,
    password: DEYE_PASSWORD,
  };
  if (DEYE_COMPANY_ID) {
    body.companyId = Number(DEYE_COMPANY_ID);
  }

  const res = await fetch(
    `${DEYE_BASE_URL}/v1.0/account/token?appId=${encodeURIComponent(DEYE_APP_ID)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }
  );

  if (!res.ok) {
    throw new Error(`Deye token HTTP ${res.status}`);
  }

  const json = await res.json();
  const accessToken = json?.accessToken || json?.data?.accessToken;
  const expiresInSec = Number(json?.expiresIn || json?.data?.expiresIn || 3600);

  if (!accessToken) {
    throw new Error(`Deye token error: ${json?.msg || "empty accessToken"}`);
  }

  memoryCache.token = accessToken;
  memoryCache.tokenExpiresAt = now + Math.max(60, expiresInSec - 180) * 1000;
  return accessToken;
}

async function fetchDeyeTelemetry() {
  const { DEYE_DEVICE_SN } = process.env;
  const token = await getDeyeToken();

  if (!token || !DEYE_DEVICE_SN) {
    return null;
  }

  const res = await fetch(`${DEYE_BASE_URL}/v1.0/device/latest`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      deviceList: [DEYE_DEVICE_SN],
    }),
  });

  if (!res.ok) {
    if (res.status === 401) {
      memoryCache.token = null;
      memoryCache.tokenExpiresAt = 0;
    }
    throw new Error(`Deye latest HTTP ${res.status}`);
  }

  const json = await res.json();
  const device = json?.deviceList?.[0] || json?.data?.deviceList?.[0] || json?.data || {};
  const list = device.dataList || device.data || [];

  const socRaw = findMetric(list, ["soc", "battery_soc", "bms_soc", "remaining_capacity"]);
  const housePowerRaw = findMetric(list, [
    "load_power",
    "total_load_power",
    "loadpower",
    "ups_power",
    "home_load_power",
  ]);
  const gridVoltageRaw = findMetric(list, [
    "grid_voltage",
    "ac_input_voltage",
    "u_grid",
    "grid_v",
    "v_grid",
    "grid_voltage_l1",
  ]);
  const gridFreqRaw = findMetric(list, [
    "grid_frequency",
    "ac_freq",
    "freq_grid",
    "grid_hz",
    "grid_freq",
  ]);
  const pvPowerRaw = findMetric(list, [
    "pv_power",
    "total_pv_power",
    "dc_input_power",
    "solar_power",
  ]);
  const dailyPvRaw = findMetric(list, [
    "daily_pv",
    "day_pv_energy",
    "daily_energy_pv",
    "daily_production",
  ]);
  const batPowerRaw = findMetric(list, [
    "battery_power",
    "batt_power",
    "charge_discharge_power",
    "battery_output_power",
  ]);
  const invTempRaw = findMetric(list, [
    "inverter_temp",
    "ac_temp",
    "radiator_temp",
    "dc_temp",
    "temp",
  ]);
  const batTempRaw = findMetric(list, [
    "battery_temp",
    "bms_temp",
    "batt_temp",
  ]);

  const gridVoltageV = Number.isFinite(Number(gridVoltageRaw)) ? Math.round(Number(gridVoltageRaw)) : 0;
  const housePowerW = Number.isFinite(Number(housePowerRaw)) ? Math.round(Number(housePowerRaw)) : 0;
  const batPowerW = Number.isFinite(Number(batPowerRaw)) ? Math.round(Number(batPowerRaw)) : 0;
  const soc = Number.isFinite(Number(socRaw))
    ? Math.max(0, Math.min(100, Math.round(Number(socRaw))))
    : 0;

  const gridOnline = gridVoltageV > 50 || (Number(device.connectStatus) === 1 && gridVoltageV > 50);

  return {
    deyeTime: formatTimeFromTimestamp(device.collectionTime) || getKyivNowParts().hhmm,
    gridOnline,
    soc,
    housePowerW,
    gridVoltageV,
    gridFreqHz: Number.isFinite(Number(gridFreqRaw))
      ? Number(gridFreqRaw).toFixed(1).replace(".", ",")
      : "50,0",
    solarPowerW: Number.isFinite(Number(pvPowerRaw)) ? Math.round(Number(pvPowerRaw)) : 0,
    solarDailyKwh: Number.isFinite(Number(dailyPvRaw))
      ? Number(dailyPvRaw).toFixed(1).replace(".", ",")
      : "0,0",
    battery: {
      state: batPowerW < 0 ? "discharge" : "charge",
      powerW: Math.abs(batPowerW),
    },
    inverterTempC: Number.isFinite(Number(invTempRaw)) ? Math.round(Number(invTempRaw)) : null,
    batteryTempC: Number.isFinite(Number(batTempRaw)) ? Math.round(Number(batTempRaw)) : null,
    deyeConnected: true,
  };
}

async function buildZhytomyrSchedule(kyivNow) {
  const queue = process.env.ZHYTOMYR_QUEUE || "6.1";
  let offIntervals = [
    ["06:00", "10:30"],
    ["14:00", "21:00"],
    ["23:30", "24:00"],
  ];

  if (process.env.ZHYTOMYR_OFF_INTERVALS) {
    try {
      const parsed = JSON.parse(process.env.ZHYTOMYR_OFF_INTERVALS);
      if (Array.isArray(parsed)) offIntervals = parsed;
    } catch {
      // ignore invalid env json
    }
  }

  if (process.env.ZHYTOMYR_SCHEDULE_URL) {
    try {
      const res = await fetch(process.env.ZHYTOMYR_SCHEDULE_URL, {
        headers: { Accept: "application/json" },
      });
      if (res.ok) {
        const data = await res.json();
        const intervals =
          data?.groups?.[queue]?.offIntervals ||
          data?.offIntervals ||
          data?.intervals;
        if (Array.isArray(intervals) && intervals.length > 0) {
          offIntervals = intervals;
          memoryCache.lastSchedule = intervals;
        }
      }
    } catch {
      if (memoryCache.lastSchedule) {
        offIntervals = memoryCache.lastSchedule;
      }
    }
  }

  const normalizedOff = offIntervals
    .map(([startStr, endStr]) => ({
      startStr,
      endStr,
      startMin: Math.max(0, Math.min(1440, parseMinutes(startStr))),
      endMin: Math.max(0, Math.min(1440, parseMinutes(endStr))),
    }))
    .filter((i) => i.endMin > i.startMin)
    .sort((a, b) => a.startMin - b.startMin);

  const segments = [];
  let cursor = 0;

  for (const off of normalizedOff) {
    if (off.startMin > cursor) {
      segments.push({
        start: Number(((cursor / 1440) * 100).toFixed(2)),
        width: Number((((off.startMin - cursor) / 1440) * 100).toFixed(2)),
        color: "amber",
      });
    }
    segments.push({
      start: Number(((off.startMin / 1440) * 100).toFixed(2)),
      width: Number((((off.endMin - off.startMin) / 1440) * 100).toFixed(2)),
      color: "gray",
    });
    cursor = off.endMin;
  }

  if (cursor < 1440) {
    segments.push({
      start: Number(((cursor / 1440) * 100).toFixed(2)),
      width: Number((((1440 - cursor) / 1440) * 100).toFixed(2)),
      color: "amber",
    });
  }

  const nowMin = kyivNow.minutesOfDay;
  const activeOff = normalizedOff.find((i) => nowMin >= i.startMin && nowMin < i.endMin);
  const nextOff = normalizedOff.find((i) => i.startMin > nowMin);

  let statusText = "Світло за графіком";
  let countdown = "";
  let isOffNow = false;

  if (activeOff) {
    isOffNow = true;
    statusText = `Відключення ${activeOff.startStr}–${activeOff.endStr}`;
    countdown = formatDurationUkrainian(activeOff.endMin - nowMin);
  } else if (nextOff) {
    statusText = `Відключення ${nextOff.startStr}–${nextOff.endStr}`;
    countdown = formatDurationUkrainian(nextOff.startMin - nowMin);
  } else if (normalizedOff.length > 0) {
    const firstTomorrow = normalizedOff[0];
    statusText = `Відключення ${firstTomorrow.startStr}–${firstTomorrow.endStr}`;
    countdown = formatDurationUkrainian(1440 - nowMin + firstTomorrow.startMin);
  }

  const tickSet = new Set();
  for (const off of normalizedOff) {
    if (off.startStr !== "00:00") tickSet.add(off.startStr);
    if (off.endStr !== "24:00") tickSet.add(off.endStr);
  }
  const ticks = Array.from(tickSet).slice(0, 6);

  return {
    provider: "Житомир обленерго",
    queue,
    isOffNow,
    statusText,
    countdown,
    cursorPercent: Number(((nowMin / 1440) * 100).toFixed(2)),
    ticks: ticks.length ? ticks : ["06:00", "10:30", "14:00", "21:00", "23:30"],
    segments,
  };
}

export default async function handler(req, res) {
  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  const forceRefresh = req.query?.refresh === "1";
  const now = Date.now();

  if (!forceRefresh && memoryCache.payload && now < memoryCache.expiresAt) {
    res.setHeader("Cache-Control", "s-maxage=30, stale-while-revalidate=60");
    return res.status(200).json(memoryCache.payload);
  }

  const kyivNow = getKyivNowParts(new Date());

  try {
    const [deyeLive, schedule] = await Promise.all([
      fetchDeyeTelemetry().catch((err) => ({ deyeError: err.message, deyeConnected: false })),
      buildZhytomyrSchedule(kyivNow),
    ]);

    const hasRealDeye = deyeLive && deyeLive.deyeConnected;

    const payload = {
      updatedAt: kyivNow.hhmm,
      date: kyivNow.dateStr,
      deyeTime: hasRealDeye ? deyeLive.deyeTime : kyivNow.hhmm,
      gridOnline: hasRealDeye ? deyeLive.gridOnline : true,
      soc: hasRealDeye ? deyeLive.soc : 99,
      housePowerW: hasRealDeye ? deyeLive.housePowerW : 420,
      gridVoltageV: hasRealDeye ? deyeLive.gridVoltageV : 221,
      gridFreqHz: hasRealDeye ? deyeLive.gridFreqHz : "50,0",
      solarPowerW: hasRealDeye ? deyeLive.solarPowerW : 0,
      solarDailyKwh: hasRealDeye ? deyeLive.solarDailyKwh : "0,0",
      battery: hasRealDeye
        ? deyeLive.battery
        : { state: "charge", powerW: 477 },
      inverterTempC: hasRealDeye && deyeLive.inverterTempC !== null ? deyeLive.inverterTempC : 36,
      batteryTempC: hasRealDeye && deyeLive.batteryTempC !== null ? deyeLive.batteryTempC : 10,
      schedule,
      mode: hasRealDeye ? "live" : "demo",
      warning: deyeLive?.deyeError || null,
    };

    memoryCache.payload = payload;
    memoryCache.expiresAt = now + CACHE_TTL_MS;

    res.setHeader(
      "Cache-Control",
      forceRefresh ? "no-store, max-age=0" : "s-maxage=30, stale-while-revalidate=60"
    );
    return res.status(200).json(payload);
  } catch (err) {
    const fallback = memoryCache.payload || {
      updatedAt: kyivNow.hhmm,
      deyeTime: kyivNow.hhmm,
      gridOnline: true,
      soc: 0,
      housePowerW: 0,
      gridVoltageV: 0,
      gridFreqHz: "50,0",
      solarPowerW: 0,
      solarDailyKwh: "0,0",
      battery: { state: "charge", powerW: 0 },
      inverterTempC: "--",
      batteryTempC: "--",
      schedule: await buildZhytomyrSchedule(kyivNow),
      mode: "error",
      warning: err.message,
    };

    res.setHeader("Cache-Control", "no-store");
    return res.status(200).json(fallback);
  }
}
