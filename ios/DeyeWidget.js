const API_URL = "https://deya-eta.vercel.app/api/widget";
const DASHBOARD_URL = "https://deya-eta.vercel.app/";

const colors = {
  background: "#101B2C",
  panel: "#142238",
  text: "#F4F7FB",
  muted: "#8EA7BD",
  cyan: "#9BE7F2",
  teal: "#59D8C6",
  green: "#6EE7B7",
  track: "#263A4D",
  outage: "#48566A",
  error: "#FCA5A5",
};

async function loadPayload() {
  const request = new Request(`${API_URL}?t=${Date.now()}`);
  request.method = "GET";
  request.timeoutInterval = 15;
  request.headers = { Accept: "application/json" };

  const payload = await request.loadJSON();
  if (!payload || typeof payload !== "object" || !("soc" in payload)) {
    throw new Error("API повернув неочікувані дані");
  }
  return payload;
}

function addSocPanel(widget, payload) {
  const panel = widget.addStack();
  panel.layoutVertically();
  panel.backgroundColor = new Color(colors.panel);
  panel.cornerRadius = 11;
  panel.setPadding(8, 10, 8, 10);

  const row = panel.addStack();
  row.layoutHorizontally();
  row.centerAlignContent();
  const label = row.addText("ЗАРЯД БАТАРЕЇ");
  label.font = Font.semiboldSystemFont(9);
  label.textColor = new Color(colors.muted);
  row.addSpacer();

  const soc = Math.max(0, Math.min(100, Number(payload.soc ?? 0)));
  const value = row.addText(`${soc}%`);
  value.font = Font.boldSystemFont(20);
  value.textColor = new Color(colors.text);

  panel.addSpacer(4);
  const bar = panel.addStack();
  bar.layoutHorizontally();
  const filled = Math.round(soc / 5);
  const active = bar.addText("▰".repeat(filled));
  active.font = Font.mediumSystemFont(8);
  active.textColor = new Color(colors.teal);
  const remaining = bar.addText("▱".repeat(20 - filled));
  remaining.font = Font.mediumSystemFont(8);
  remaining.textColor = new Color(colors.track);
}

function addMetricCard(row, width, label, value, detail) {
  const card = row.addStack();
  card.layoutVertically();
  card.backgroundColor = new Color(colors.panel);
  card.cornerRadius = 10;
  card.setPadding(7, 9, 7, 9);
  card.size = new Size(width, 57);

  const title = card.addText(label);
  title.font = Font.systemFont(8);
  title.textColor = new Color(colors.muted);
  title.lineLimit = 1;

  card.addSpacer(2);
  const mainValue = card.addText(value);
  mainValue.font = Font.boldSystemFont(14);
  mainValue.textColor = new Color(colors.text);
  mainValue.lineLimit = 1;

  if (detail) {
    const subValue = card.addText(detail);
    subValue.font = Font.systemFont(7);
    subValue.textColor = new Color(colors.cyan);
    subValue.lineLimit = 1;
  }
}

function addMetricGrid(widget, payload, family) {
  const battery = payload.battery ?? {};
  const cardWidth = family === "large" ? 150 : 128;
  const solarDaily = payload.solarDailyKwh ?? "0,0";

  const rows = [
    [
      ["⌂  БУДИНОК", watts(payload.housePowerW), "Споживання зараз"],
      ["⚡  МЕРЕЖА", watts(payload.gridPowerW),
        `${payload.gridVoltageV ?? "—"} В · ${payload.gridFreqHz ?? "—"} Гц`],
    ],
    [
      ["☀  ГЕНЕРАЦІЯ", watts(payload.solarPowerW), `${solarDaily} кВт·год сьогодні`],
      [battery.state === "discharge" ? "🔋  БАТАРЕЯ · ВІДДАЄ" : "🔋  БАТАРЕЯ · ЗАРЯД",
        watts(battery.powerW), "Потужність батареї"],
    ],
  ];

  for (const [index, metrics] of rows.entries()) {
    if (index > 0) widget.addSpacer(6);
    const row = widget.addStack();
    row.layoutHorizontally();
    addMetricCard(row, cardWidth, ...metrics[0]);
    row.addSpacer(6);
    addMetricCard(row, cardWidth, ...metrics[1]);
  }
}

function addTemperatures(widget, payload) {
  widget.addSpacer(6);
  const row = widget.addStack();
  row.layoutHorizontally();
  row.centerAlignContent();
  row.backgroundColor = new Color("#0D1929");
  row.cornerRadius = 8;
  row.setPadding(6, 8, 6, 8);

  const inverter = row.addText(`ІНВЕРТОР  ${payload.inverterTempC ?? "--"}°C`);
  inverter.font = Font.semiboldSystemFont(8);
  inverter.textColor = new Color(colors.cyan);
  row.addSpacer();
  const battery = row.addText(`БАТАРЕЯ  ${payload.batteryTempC ?? "--"}°C`);
  battery.font = Font.semiboldSystemFont(8);
  battery.textColor = new Color(colors.cyan);
}

function addSchedule(widget, payload, family) {
  const schedule = payload.schedule;
  if (!schedule) return;

  widget.addSpacer(6);
  const panel = widget.addStack();
  panel.layoutVertically();
  panel.backgroundColor = new Color("#0D1929");
  panel.cornerRadius = 9;
  panel.setPadding(7, 8, 7, 8);

  const header = panel.addStack();
  header.layoutHorizontally();
  header.centerAlignContent();
  const title = header.addText(`ГРАФІК ВІДКЛЮЧЕНЬ · ${schedule.provider ?? "Лугини"} · ${schedule.queue ?? "6.1"}`);
  title.font = Font.semiboldSystemFont(8);
  title.textColor = new Color(colors.muted);
  title.lineLimit = 1;

  panel.addSpacer(3);
  const statusRow = panel.addStack();
  statusRow.layoutHorizontally();
  statusRow.centerAlignContent();
  const status = statusRow.addText(schedule.statusText ?? "Графік недоступний");
  status.font = Font.semiboldSystemFont(9);
  status.textColor = new Color(colors.text);
  status.lineLimit = 1;
  statusRow.addSpacer(4);
  const countdown = statusRow.addText(schedule.countdown ?? "");
  countdown.font = Font.systemFont(8);
  countdown.textColor = new Color(colors.teal);
  countdown.lineLimit = 1;

  panel.addSpacer(5);
  const bar = panel.addStack();
  bar.layoutHorizontally();
  const slots = 48;
  const cursorSlot = Number.isFinite(Number(schedule.cursorPercent))
    ? Math.min(slots - 1, Math.floor((Number(schedule.cursorPercent) / 100) * slots))
    : -1;
  const slotColors = [];
  for (let slot = 0; slot < slots; slot++) {
    const midpoint = ((slot + 0.5) / slots) * 100;
    const segment = (schedule.segments ?? []).find((item) =>
      midpoint >= Number(item.start) && midpoint < Number(item.start) + Number(item.width)
    );
    slotColors.push(slot === cursorSlot
      ? colors.text
      : segment
        ? segment.color === "gray" ? colors.outage : colors.teal
        : colors.track);
  }

  let runStart = 0;
  while (runStart < slots) {
    let runEnd = runStart + 1;
    while (runEnd < slots && slotColors[runEnd] === slotColors[runStart]) runEnd++;
    const piece = bar.addText("━".repeat(runEnd - runStart));
    piece.font = Font.mediumSystemFont(8);
    piece.textColor = new Color(slotColors[runStart]);
    runStart = runEnd;
  }

  if (family !== "small" && Array.isArray(schedule.ticks) && schedule.ticks.length > 0) {
    panel.addSpacer(3);
    const ticks = panel.addStack();
    ticks.layoutHorizontally();
    for (const [index, tick] of schedule.ticks.entries()) {
      if (index > 0) ticks.addSpacer();
      const text = ticks.addText(tick);
      text.font = Font.systemFont(7);
      text.textColor = new Color(colors.muted);
    }
  }
}

function watts(value) {
  return value == null ? "— Вт" : `${value} Вт`;
}

function makeWidget(payload, errorMessage) {
  const widget = new ListWidget();
  const family = config.widgetFamily ?? "large";
  const isSmall = family === "small";

  widget.backgroundColor = new Color(colors.background);
  widget.setPadding(11, 12, 10, 12);
  widget.url = DASHBOARD_URL;
  widget.refreshAfterDate = new Date(Date.now() + 5 * 60 * 1000);

  const header = widget.addStack();
  header.layoutHorizontally();
  header.centerAlignContent();
  const title = header.addText("Deye Cloud  ·  Лугини 6.1");
  title.font = Font.boldSystemFont(12);
  title.textColor = new Color(colors.text);
  title.lineLimit = 1;
  header.addSpacer(4);

  const batteryPowered = payload?.gridOnline === false && payload?.battery?.state === "discharge";
  const statusText = errorMessage
    ? "Помилка"
    : payload?.gridOnline
      ? "Світло є"
      : batteryPowered
        ? "Від батареї"
        : "Світла немає";
  const status = header.addText(statusText);
  status.font = Font.semiboldSystemFont(9);
  status.textColor = new Color(errorMessage ? colors.error : batteryPowered ? colors.teal : colors.green);
  status.lineLimit = 1;

  if (errorMessage) {
    widget.addSpacer(10);
    const error = widget.addText("Не вдалося завантажити дані. Перевірте інтернет і запустіть скрипт повторно.");
    error.font = Font.systemFont(10);
    error.textColor = new Color(colors.error);
    error.lineLimit = 4;
    return widget;
  }

  widget.addSpacer(7);
  addSocPanel(widget, payload);
  widget.addSpacer(7);
  addMetricGrid(widget, payload, family);
  if (!isSmall) addTemperatures(widget, payload);
  addSchedule(widget, payload, family);

  widget.addSpacer();
  const updated = widget.addText(`Оновлено: ${payload.updatedAt ?? "—"}  ·  Deye ${payload.deyeTime ?? "—"}`);
  updated.font = Font.systemFont(8);
  updated.textColor = new Color(colors.muted);
  updated.rightAlignText();

  return widget;
}

let payload = null;
let errorMessage = null;

try {
  payload = await loadPayload();
} catch (error) {
  errorMessage = String(error);
  console.error(`Deye widget refresh failed: ${errorMessage}`);
}

const widget = makeWidget(payload, errorMessage);
if (config.runsInWidget) {
  Script.setWidget(widget);
} else {
  await widget.presentLarge();
}
Script.complete();
