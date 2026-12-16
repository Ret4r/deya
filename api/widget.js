// api/widget.js
import { createHash } from "node:crypto";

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
  const normalizeKey = (value) =>
    String(value || "")
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "");
  const normalizedKeys = keys.map(normalizeKey);
  for (const item of dataList) {
    const key = normalizeKey(item.key || item.name || item.title || item.code);
    if (normalizedKeys.some((normalizedKey) =>
      key === normalizedKey ||
      key.startsWith(normalizedKey) ||
      key.endsWith(normalizedKey)
    )) {
      const match = String(item.value ?? "").match(/-?\d+(?:[.,]\d+)?/);
      if (match) return Number(match[0].replace(",", "."));
      return item.value;
    }
  }
  return null;
}

function flattenDataObject(value, prefix = "", result = []) {
  if (!value || typeof value !== "object") return result;
  for (const [key, child] of Object.entries(value)) {
    const fullKey = prefix ? `${prefix}_${key}` : key;
    if (child && typeof child === "object" && !Array.isArray(child)) {
      flattenDataObject(child, fullKey, result);
    } else if (Array.isArray(child)) {
      for (const entry of child) {
        if (entry && typeof entry === "object") {
          flattenDataObject(entry, fullKey, result);
        }
      }
    } else if (typeof child === "number" || typeof child === "string") {
      result.push({ key: fullKey, value: child });
    }
  }
  return result;
}

function formatScheduleTime(value) {
  if (typeof value === "number") {
    const ms = value > 1e12 ? value : value * 1000;
    return getKyivNowParts(new Date(ms)).hhmm;
  }

  const text = String(value || "").trim();
  const clock = text.match(/(?:^|[T\s])(\d{1,2}):(\d{2})(?:[:\d]*)?/);
  if (clock) {
    return `${clock[1].padStart(2, "0")}:${clock[2].padStart(2, "0")}`;
  }

  const simple = text.match(/^(\d{1,2}):(\d{2})$/);
  return simple ? `${simple[1].padStart(2, "0")}:${simple[2].padStart(2, "0")}` : null;
}

function parseScheduleIntervals(data, queue) {
  if (!data) return null;

  const candidates = [
    data?.groups?.[queue]?.offIntervals,
    data?.groups?.[queue]?.intervals,
    data?.groups?.[queue]?.outages,
    data?.groups?.[queue]?.schedule,
    data?.groups?.[queue],
    data?.[queue]?.offIntervals,
    data?.[queue]?.intervals,
    data?.[queue]?.outages,
    data?.[queue]?.schedule,
    data?.[queue],
    data?.offIntervals,
    data?.intervals,
    data?.outages,
  ];
  const raw = candidates.find((item) => Array.isArray(item) && item.length > 0);
  if (!raw) return null;

  const intervals = raw.map((item) => {
    if (Array.isArray(item) && item.length >= 2) {
      return [formatScheduleTime(item[0]), formatScheduleTime(item[1])];
    }
    if (typeof item === "string") {
      const parts = item.split(/[-–—]/).map((part) => formatScheduleTime(part));
      if (parts.length >= 2) return parts;
    }
    if (item && typeof item === "object") {
      const start = formatScheduleTime(
        item.start ?? item.startTime ?? item.start_time ?? item.from ?? item.begin
      );
      const end = formatScheduleTime(
        item.end ?? item.endTime ?? item.end_time ?? item.to ?? item.finish
      );
      return [start, end];
    }
    return [null, null];
  }).filter(([start, end]) => start && end);

  return intervals.length > 0 ? intervals : null;
}

async function getDeyeToken() {
  const now = Date.now();
  if (memoryCache.token && now < memoryCache.tokenExpiresAt) {
    return memoryCache.token;
  }

  const DEYE_APP_ID = process.env.DEYE_APP_ID || process.env.DEYE_APP_KEY;
  const DEYE_APP_SECRET = process.env.DEYE_APP_SECRET || process.env.DEYE_APP_SECRET_KEY;
  const DEYE_EMAIL = process.env.DEYE_EMAIL || process.env.DEYE_USER_EMAIL;
  const DEYE_PASSWORD = process.env.DEYE_PASSWORD || process.env.DEYE_USER_PASSWORD;
  const DEYE_COMPANY_ID = process.env.DEYE_COMPANY_ID;
  const missing = [
    ["DEYE_APP_ID", DEYE_APP_ID],
    ["DEYE_APP_SECRET", DEYE_APP_SECRET],
    ["DEYE_EMAIL", DEYE_EMAIL],
    ["DEYE_PASSWORD", DEYE_PASSWORD],
  ].filter(([, value]) => !value).map(([name]) => name);
  if (missing.length > 0) {
    throw new Error(`Deye env missing: ${missing.join(", ")}`);
  }

  const passwordHash = /^[a-f0-9]{64}$/i.test(DEYE_PASSWORD)
    ? DEYE_PASSWORD.toLowerCase()
    : createHash("sha256").update(DEYE_PASSWORD).digest("hex");

  const body = {
    appSecret: DEYE_APP_SECRET,
    email: DEYE_EMAIL,
    password: passwordHash,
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
    const text = await res.text();
    throw new Error(`Deye token HTTP ${res.status}: ${text.slice(0, 300)}`);
  }

  const json = await res.json();
  if (json?.success === false) {
    throw new Error(`Deye token error: ${json?.msg || "authentication failed"}`);
  }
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
  const DEYE_DEVICE_SN = process.env.DEYE_DEVICE_SN || process.env.DEYE_SERIAL_NUMBER;
  const DEYE_STATION_ID = process.env.DEYE_STATION_ID;
  const token = await getDeyeToken();

  if (!token) {
    throw new Error("Deye authentication failed");
  }

  let list = [];
  let collectionTime = null;
  let deviceState = null;
  let latestError = null;
  let deviceTelemetryFound = false;

  if (DEYE_DEVICE_SN) {
    const res = await fetch(`${DEYE_BASE_URL}/v1.0/device/latest`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ deviceList: [DEYE_DEVICE_SN] }),
    });

    if (res.ok) {
      const json = await res.json();
      if (json?.success === false) {
        latestError = json?.msg || "device latest request failed";
      } else {
        const deviceDataList =
          json?.deviceDataList ||
          json?.data?.deviceDataList ||
          json?.deviceList ||
          json?.data?.deviceList ||
          json?.dataList ||
          (Array.isArray(json?.data) ? json.data : []);
        if (
          Array.isArray(deviceDataList) &&
          deviceDataList.some((item) => item && (item.key || item.name) && "value" in item)
        ) {
          list = deviceDataList;
          deviceTelemetryFound = list.length > 0;
        } else {
          const device = Array.isArray(deviceDataList)
            ? deviceDataList.find((item) =>
                String(item.deviceSn || item.sn || item.serialNumber || "").toUpperCase() ===
                String(DEYE_DEVICE_SN).toUpperCase()
              ) || deviceDataList[0] || {}
            : {};
          const deviceMetrics = device.dataList || device.data;
          list = Array.isArray(deviceMetrics)
            ? deviceMetrics
            : flattenDataObject(deviceMetrics || device);
          deviceTelemetryFound = list.length > 0;
          if (!collectionTime) collectionTime = device.collectionTime || device.collectTime || null;
          if (deviceState === null) deviceState = device.deviceState ?? device.connectStatus ?? null;
        }
      }
    } else {
      if (res.status === 401) {
        memoryCache.token = null;
        memoryCache.tokenExpiresAt = 0;
      }
      const text = await res.text();
      latestError = `Deye latest HTTP ${res.status}: ${text.slice(0, 300)}`;
    }
  }

  if ((!Array.isArray(list) || list.length === 0) && !latestError) {
    latestError = DEYE_DEVICE_SN
      ? `Deye device/latest не повернув телеметрію для серійного номера ${DEYE_DEVICE_SN}`
      : "DEYE_DEVICE_SN не задано: запит device/latest не може отримати температури";
  }

  if ((!Array.isArray(list) || list.length === 0) && DEYE_STATION_ID) {
    const latestStationRes = await fetch(`${DEYE_BASE_URL}/v1.0/station/latest`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ stationId: Number(DEYE_STATION_ID) || DEYE_STATION_ID }),
    });

    if (latestStationRes.ok) {
      const latestStationJson = await latestStationRes.json();
      const stationData =
        latestStationJson?.data ||
        latestStationJson?.station ||
        latestStationJson;
      list = flattenDataObject(stationData);
      collectionTime =
        stationData.lastUpdateTime ||
        stationData.collectionTime ||
        stationData.collectTime ||
        null;
      deviceState = stationData.connectionStatus ?? stationData.deviceState ?? null;
    }
  }

  if (!Array.isArray(list) || list.length === 0) {
    const stationRes = await fetch(`${DEYE_BASE_URL}/v1.0/station/list`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ page: 1, size: 20 }),
    });

    if (!stationRes.ok) {
      throw new Error(
        latestError ||
        (!DEYE_DEVICE_SN
          ? "Deye env missing: DEYE_DEVICE_SN"
          : `Deye station/list HTTP ${stationRes.status}`)
      );
    }

    const stationJson = await stationRes.json();
    const stations =
      stationJson?.stationList ||
      stationJson?.data?.stationList ||
      stationJson?.data ||
      [];
    if (!Array.isArray(stations) || stations.length === 0) {
      throw new Error(
        latestError ||
        (!DEYE_DEVICE_SN
          ? "Deye env missing: DEYE_DEVICE_SN"
          : "Deye returned no stations or device telemetry")
      );
    }

    const station =
      stations.find((item) =>
        String(item.deviceSn || item.sn || "").toUpperCase() ===
        String(DEYE_DEVICE_SN || "").toUpperCase()
      ) || stations[0];
    const stationId = station.id || station.stationId;

    if (stationId) {
      const latestStationRes = await fetch(`${DEYE_BASE_URL}/v1.0/station/latest`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ stationId }),
      });

      if (latestStationRes.ok) {
        const latestStationJson = await latestStationRes.json();
        const stationData =
          latestStationJson?.data ||
          latestStationJson?.station ||
          latestStationJson;
        list = flattenDataObject(stationData);
        collectionTime =
          stationData.lastUpdateTime ||
          stationData.collectionTime ||
          stationData.collectTime ||
          null;
        deviceState = stationData.connectionStatus ?? stationData.deviceState ?? null;
      }
    }
  }

  if (!Array.isArray(list) || list.length === 0) {
    throw new Error(
      latestError ||
      (!DEYE_DEVICE_SN
        ? "Deye env missing: DEYE_DEVICE_SN"
        : `Deye returned no telemetry for device ${DEYE_DEVICE_SN}`)
    );
  }

  const socRaw = findMetric(list, [
    "soc",
    "battery_soc",
    "bms_soc",
    "remaining_capacity",
    "battery capacity",
    "battery_soc",
    "batterySoc",
  ]);
  const housePowerRaw = findMetric(list, [
    "load_power",
    "total_load_power",
    "loadpower",
    "ups_power",
    "home_load_power",
    "total_consumption_power",
    "consumption_power",
    "load power",
    "consumptionPower",
  ]);
  const gridVoltageRaw = findMetric(list, [
    "grid_voltage",
    "grid_voltage_a",
    "grid_voltage_b",
    "grid_voltage_c",
    "ac_input_voltage",
    "ac_input_voltage_l1",
    "u_grid",
    "grid_v",
    "v_grid",
    "grid_voltage_l1",
    "grid_voltage1",
    "grid voltage",
    "grid_voltage_r",
  ]);
  const gridFreqRaw = findMetric(list, [
    "grid_frequency",
    "grid_frequency_hz",
    "ac_frequency",
    "ac_freq_r",
    "grid_freq_r",
    "frequency",
    "ac_freq",
    "freq_grid",
    "grid_hz",
    "grid_freq",
    "grid frequency",
  ]);
  const gridPowerRaw = findMetric(list, [
    "grid_power",
    "total_grid_power",
    "grid_side_total_active_power",
    "grid_side_power",
    "grid_total_active_power",
    "active_power_grid",
    "grid_active_power",
    "grid_import_power",
    "grid_input_power",
    "power_grid",
    "gridpower",
    "grid_power_l1",
    "grid_power_l2",
    "grid_power_l3",
    "wire_power",
    "wirepower",
    "total_grid",
    "buy_power",
    "meter_power",
  ]);
  const pvPowerRaw = findMetric(list, [
    "pv_power",
    "total_pv_power",
    "dc_input_power",
    "solar_power",
    "total_solar_power",
    "generationPower",
    "generation_power",
    "pv total",
  ]);
  const dailyPvRaw = findMetric(list, [
    "daily_pv",
    "day_pv_energy",
    "daily_energy_pv",
    "daily_production",
    "daily_production_power",
    "generationValue",
    "generation_value",
    "daily pv",
    "today yield",
  ]);
  const batPowerRaw = findMetric(list, [
    "battery_power",
    "batt_power",
    "charge_discharge_power",
    "battery_output_power",
    "battery power",
    "batteryPower",
  ]);
  const invTempRaw = findMetric(list, [
    "inverter_temp",
    "inverter_temperature",
    "temperature_inverter",
    "temperature_of_inverter",
    "inverter_temperature_1",
    "inverter_temperature_2",
    "inverter_temp_1",
    "inverter_inner_temperature",
    "inner_temperature",
    "internal_temperature",
    "internal_temp",
    "radiator_temperature",
    "radiator_temp_1",
    "heatsink_temperature",
    "heatsink_temp",
    "heat_sink_temperature",
    "heat_sink_temp",
    "machine_temperature",
    "ac_temp",
    "radiator_temp",
    "dc_temp",
    "inv_temperature",
    "inverter temperature",
  ]);
  const batTempRaw = findMetric(list, [
    "battery_temp",
    "battery_temperature",
    "temperature_battery",
    "temperature_of_battery",
    "battery_temperature_1",
    "battery_temperature_2",
    "battery_temp_1",
    "battery_temp_2",
    "bms_temperature",
    "bms_temperature_1",
    "bms_temp",
    "batt_temp",
    "battery temperature",
    "battery_temp_a",
  ]);
  const gridStatusRaw = findMetric(list, [
    "grid_status",
    "grid_connection_status",
    "grid_state",
    "grid_online",
    "grid_connected",
    "grid_connection",
    "grid_on",
    "on_grid",
    "ac_input_status",
  ]);

  let gridVoltageValue = gridVoltageRaw === null ? NaN : Number(gridVoltageRaw);
  if (Number.isFinite(gridVoltageValue) && gridVoltageValue > 500) gridVoltageValue /= 10;
  const gridVoltageV = Number.isFinite(gridVoltageValue) ? Math.round(gridVoltageValue) : 0;
  let gridFreqValue = gridFreqRaw === null ? NaN : Number(gridFreqRaw);
  if (Number.isFinite(gridFreqValue) && gridFreqValue > 100) gridFreqValue /= 10;
  const gridFreqHz = Number.isFinite(gridFreqValue)
    ? gridFreqValue.toFixed(1).replace(".", ",")
    : "50,0";
  let gridPowerW = gridPowerRaw === null ? NaN : Number(gridPowerRaw);
  if (Number.isFinite(gridPowerW) && Math.abs(gridPowerW) > 100000) gridPowerW /= 10;
  gridPowerW = Number.isFinite(gridPowerW) ? Math.round(gridPowerW) : null;
  const housePowerW = Number.isFinite(Number(housePowerRaw)) ? Math.round(Number(housePowerRaw)) : 0;
  const batPowerW = Number.isFinite(Number(batPowerRaw)) ? Math.round(Number(batPowerRaw)) : 0;
  let inverterTempC = invTempRaw === null ? NaN : Number(invTempRaw);
  if (Number.isFinite(inverterTempC) && Math.abs(inverterTempC) > 150) inverterTempC /= 10;
  let batteryTempC = batTempRaw === null ? NaN : Number(batTempRaw);
  if (Number.isFinite(batteryTempC) && Math.abs(batteryTempC) > 150) batteryTempC /= 10;
  const soc = Number.isFinite(Number(socRaw))
    ? Math.max(0, Math.min(100, Math.round(Number(socRaw))))
    : 0;

  let gridOnline = gridVoltageV > 50;
  if (Number.isFinite(gridPowerW) && Math.abs(gridPowerW) > 10) gridOnline = true;
  if (gridStatusRaw !== null) {
    const status = String(gridStatusRaw).toLowerCase();
    if (["0", "false", "offline", "disconnected", "off"].includes(status)) {
      gridOnline = false;
    } else if (["1", "true", "online", "connected", "on"].includes(status)) {
      gridOnline = true;
    }
  }
  const missingMetrics = [];
  if (gridVoltageRaw === null && gridPowerRaw === null && gridStatusRaw === null) {
    missingMetrics.push("дані мережі");
  }
  if (invTempRaw === null) missingMetrics.push("температура інвертора");
  if (batTempRaw === null) missingMetrics.push("температура батареї");
  const deviceDataWarning =
    !deviceTelemetryFound && missingMetrics.some((metric) => metric.includes("температура"))
      ? DEYE_DEVICE_SN
        ? `device/latest не повернув дані для серійного номера ${DEYE_DEVICE_SN}`
        : "для температур потрібна змінна DEYE_DEVICE_SN"
      : null;
  const availableMetricNames = list
    .map((item) => item.key || item.name || item.title || item.code)
    .filter((name) => typeof name === "string")
    .slice(0, 30);

  return {
    deyeTime: formatTimeFromTimestamp(collectionTime) || getKyivNowParts().hhmm,
    gridOnline,
    soc,
    housePowerW,
    gridVoltageV: Number.isFinite(gridVoltageValue) ? gridVoltageV : null,
    gridPowerW,
    gridFreqHz: Number.isFinite(gridFreqValue) ? gridFreqHz : null,
    solarPowerW: Number.isFinite(Number(pvPowerRaw)) ? Math.round(Number(pvPowerRaw)) : 0,
    solarDailyKwh: Number.isFinite(Number(dailyPvRaw))
      ? Number(dailyPvRaw).toFixed(1).replace(".", ",")
      : "0,0",
    battery: {
      state: batPowerW < 0 ? "discharge" : "charge",
      powerW: Math.abs(batPowerW),
    },
    inverterTempC: Number.isFinite(inverterTempC) ? Math.round(inverterTempC) : null,
    batteryTempC: Number.isFinite(batteryTempC) ? Math.round(batteryTempC) : null,
    warning: missingMetrics.length
      ? [
          `Deye не повернув: ${missingMetrics.join(", ")}`,
          latestError,
          deviceDataWarning,
          `Поля у відповіді: ${availableMetricNames.join(", ") || "немає"}`,
        ].filter(Boolean).join(". ")
      : null,
    deyeConnected: true,
  };
}

async function buildZhytomyrSchedule(kyivNow, baseUrl) {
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
      const separator = process.env.ZHYTOMYR_SCHEDULE_URL.includes("?") ? "&" : "?";
      const scheduleUrl = `${process.env.ZHYTOMYR_SCHEDULE_URL}${separator}t=${Date.now()}`;
      const res = await fetch(scheduleUrl, {
        headers: { Accept: "application/json" },
        cache: "no-store",
      });
      if (res.ok) {
        const data = await res.json();
        const parsedIntervals = parseScheduleIntervals(data, queue);
        if (parsedIntervals) {
          offIntervals = parsedIntervals;
          memoryCache.lastSchedule = parsedIntervals;
        }
      }
    } catch {
      if (memoryCache.lastSchedule) {
        offIntervals = memoryCache.lastSchedule;
      }
    }
  } else if (baseUrl) {
    try {
      const scheduleUrl = `${baseUrl}/api/schedule?queue=${encodeURIComponent(queue)}&t=${Date.now()}`;
      const res = await fetch(scheduleUrl, {
        headers: { Accept: "application/json" },
        cache: "no-store",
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
      if (memoryCache.lastSchedule) offIntervals = memoryCache.lastSchedule;
    }
  }

  const normalizedOff = offIntervals
    .map(([startStr, endStr]) => {
      const startText = String(startStr).trim();
      const endText = String(endStr).trim();
      const startMin = startText === "24:00"
        ? 1440
        : Math.max(0, Math.min(1440, parseMinutes(startText)));
      const endMin = endText === "24:00"
        ? 1440
        : Math.max(0, Math.min(1440, parseMinutes(endText)));
      return { startStr, endStr, startMin, endMin };
    })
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
  const forwardedProto = req.headers?.["x-forwarded-proto"];
  const protocol = forwardedProto || (req.headers?.host?.includes("localhost") ? "http" : "https");
  const baseUrl = req.headers?.host ? `${protocol}://${req.headers.host}` : null;

  try {
    const [deyeLive, schedule] = await Promise.all([
      fetchDeyeTelemetry().catch((err) => ({ deyeError: err.message, deyeConnected: false })),
      buildZhytomyrSchedule(kyivNow, baseUrl),
    ]);

    const hasRealDeye = deyeLive && deyeLive.deyeConnected;

    const payload = {
      updatedAt: kyivNow.hhmm,
      date: kyivNow.dateStr,
      deyeTime: hasRealDeye ? deyeLive.deyeTime : kyivNow.hhmm,
      gridOnline: hasRealDeye ? deyeLive.gridOnline : false,
      soc: hasRealDeye ? deyeLive.soc : 0,
      housePowerW: hasRealDeye ? deyeLive.housePowerW : 0,
      gridVoltageV: hasRealDeye ? deyeLive.gridVoltageV : 0,
      gridPowerW: hasRealDeye ? deyeLive.gridPowerW : 0,
      gridFreqHz: hasRealDeye ? deyeLive.gridFreqHz : "0,0",
      solarPowerW: hasRealDeye ? deyeLive.solarPowerW : 0,
      solarDailyKwh: hasRealDeye ? deyeLive.solarDailyKwh : "0,0",
      battery: hasRealDeye
        ? deyeLive.battery
        : { state: "charge", powerW: 0 },
      inverterTempC: hasRealDeye && deyeLive.inverterTempC !== null ? deyeLive.inverterTempC : "--",
      batteryTempC: hasRealDeye && deyeLive.batteryTempC !== null ? deyeLive.batteryTempC : "--",
      schedule,
      mode: hasRealDeye ? "live" : "demo",
      warning: deyeLive?.deyeError || deyeLive?.warning || null,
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
      gridOnline: false,
      soc: 0,
      housePowerW: 0,
      gridVoltageV: 0,
      gridPowerW: 0,
      gridFreqHz: "50,0",
      solarPowerW: 0,
      solarDailyKwh: "0,0",
      battery: { state: "charge", powerW: 0 },
      inverterTempC: "--",
      batteryTempC: "--",
      schedule: await buildZhytomyrSchedule(kyivNow, baseUrl),
      mode: "error",
      warning: err.message,
    };

    res.setHeader("Cache-Control", "no-store");
    return res.status(200).json(fallback);
  }
}
