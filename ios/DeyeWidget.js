var API_URL = "https://deya-eta.vercel.app/api/widget";
var DASHBOARD_URL = "https://deya-eta.vercel.app/";

var colors = {
  background: "#101B2C",
  panel: "#142238",
  text: "#F4F7FB",
  muted: "#8EA7BD",
  cyan: "#9BE7F2",
  teal: "#59D8C6",
  green: "#6EE7B7",
  track: "#263A4D",
  outage: "#48566A",
  error: "#FCA5A5"
};

function valueOr(value, fallback) {
  if (value === undefined || value === null || value === "") return fallback;
  return value;
}

function watts(value) {
  if (value === undefined || value === null) return "— Вт";
  return String(value) + " Вт";
}

function repeatText(character, count) {
  var result = "";
  for (var index = 0; index < count; index++) result += character;
  return result;
}

function loadPayload() {
  var request = new Request(API_URL + "?t=" + Date.now());
  request.method = "GET";
  request.timeoutInterval = 15;
  request.headers = { Accept: "application/json" };

  return request.loadJSON().then(function (payload) {
    if (!payload || typeof payload !== "object" || payload.soc === undefined) {
      throw new Error("API повернув неочікувані дані");
    }
    return payload;
  });
}

function addSocPanel(widget, payload) {
  var panel = widget.addStack();
  panel.layoutVertically();
  panel.backgroundColor = new Color(colors.panel);
  panel.cornerRadius = 11;
  panel.setPadding(8, 10, 8, 10);

  var row = panel.addStack();
  row.layoutHorizontally();
  row.centerAlignContent();
  var label = row.addText("ЗАРЯД БАТАРЕЇ");
  label.font = Font.semiboldSystemFont(9);
  label.textColor = new Color(colors.muted);
  row.addSpacer();

  var soc = Number(payload.soc);
  if (!isFinite(soc)) soc = 0;
  soc = Math.max(0, Math.min(100, soc));
  var value = row.addText(Math.round(soc) + "%");
  value.font = Font.boldSystemFont(20);
  value.textColor = new Color(colors.text);

  panel.addSpacer(4);
  var bar = panel.addStack();
  bar.layoutHorizontally();
  var filled = Math.round(soc / 5);
  var active = bar.addText(repeatText("▰", filled));
  active.font = Font.mediumSystemFont(8);
  active.textColor = new Color(colors.teal);
  var remaining = bar.addText(repeatText("▱", 20 - filled));
  remaining.font = Font.mediumSystemFont(8);
  remaining.textColor = new Color(colors.track);
}

function addMetricCard(row, width, label, value, detail) {
  var card = row.addStack();
  card.layoutVertically();
  card.backgroundColor = new Color(colors.panel);
  card.cornerRadius = 10;
  card.setPadding(7, 9, 7, 9);
  card.size = new Size(width, 57);

  var title = card.addText(label);
  title.font = Font.systemFont(8);
  title.textColor = new Color(colors.muted);
  title.lineLimit = 1;

  card.addSpacer(2);
  var mainValue = card.addText(value);
  mainValue.font = Font.boldSystemFont(14);
  mainValue.textColor = new Color(colors.text);
  mainValue.lineLimit = 1;

  if (detail) {
    var subValue = card.addText(detail);
    subValue.font = Font.systemFont(7);
    subValue.textColor = new Color(colors.cyan);
    subValue.lineLimit = 1;
  }
}

function addMetricGrid(widget, payload, family) {
  var battery = payload.battery || {};
  var cardWidth = family === "large" ? 150 : 128;
  var solarDaily = valueOr(payload.solarDailyKwh, "0,0");

  var rowOne = widget.addStack();
  rowOne.layoutHorizontally();
  addMetricCard(rowOne, cardWidth, "⌂  БУДИНОК",
    watts(payload.housePowerW), "Споживання зараз");
  rowOne.addSpacer(6);
  addMetricCard(rowOne, cardWidth, "⚡  МЕРЕЖА",
    watts(payload.gridPowerW),
    valueOr(payload.gridVoltageV, "—") + " В · " +
      valueOr(payload.gridFreqHz, "—") + " Гц");

  widget.addSpacer(6);
  var rowTwo = widget.addStack();
  rowTwo.layoutHorizontally();
  addMetricCard(rowTwo, cardWidth, "☀  ГЕНЕРАЦІЯ",
    watts(payload.solarPowerW), solarDaily + " кВт·год сьогодні");

  var batteryLabel = "🔋  БАТАРЕЯ · ЗАРЯД";
  if (battery.state === "discharge") batteryLabel = "🔋  БАТАРЕЯ · ВІДДАЄ";
  rowTwo.addSpacer(6);
  addMetricCard(rowTwo, cardWidth, batteryLabel,
    watts(battery.powerW), "Потужність батареї");
}

function addTemperatures(widget, payload) {
  widget.addSpacer(6);
  var row = widget.addStack();
  row.layoutHorizontally();
  row.centerAlignContent();
  row.backgroundColor = new Color("#0D1929");
  row.cornerRadius = 8;
  row.setPadding(6, 8, 6, 8);

  var inverter = row.addText(
    "ІНВЕРТОР  " + valueOr(payload.inverterTempC, "--") + "°C"
  );
  inverter.font = Font.semiboldSystemFont(8);
  inverter.textColor = new Color(colors.cyan);
  row.addSpacer();
  var battery = row.addText(
    "БАТАРЕЯ  " + valueOr(payload.batteryTempC, "--") + "°C"
  );
  battery.font = Font.semiboldSystemFont(8);
  battery.textColor = new Color(colors.cyan);
}

function addSchedule(widget, payload, family) {
  var schedule = payload.schedule;
  if (!schedule) return;

  widget.addSpacer(6);
  var panel = widget.addStack();
  panel.layoutVertically();
  panel.backgroundColor = new Color("#0D1929");
  panel.cornerRadius = 9;
  panel.setPadding(7, 8, 7, 8);

  var title = panel.addText(
    "ГРАФІК ВІДКЛЮЧЕНЬ · " +
    valueOr(schedule.provider, "Лугини") + " · " +
    valueOr(schedule.queue, "6.1")
  );
  title.font = Font.semiboldSystemFont(8);
  title.textColor = new Color(colors.muted);
  title.lineLimit = 1;

  panel.addSpacer(3);
  var statusRow = panel.addStack();
  statusRow.layoutHorizontally();
  statusRow.centerAlignContent();
  var status = statusRow.addText(valueOr(schedule.statusText, "Графік недоступний"));
  status.font = Font.semiboldSystemFont(9);
  status.textColor = new Color(colors.text);
  status.lineLimit = 1;
  statusRow.addSpacer(4);
  var countdown = statusRow.addText(valueOr(schedule.countdown, ""));
  countdown.font = Font.systemFont(8);
  countdown.textColor = new Color(colors.teal);
  countdown.lineLimit = 1;

  panel.addSpacer(5);
  var bar = panel.addStack();
  bar.layoutHorizontally();

  var slots = 48;
  var cursorPercent = Number(schedule.cursorPercent);
  var cursorSlot = -1;
  if (isFinite(cursorPercent)) {
    cursorSlot = Math.min(slots - 1, Math.floor(cursorPercent / 100 * slots));
  }

  var segments = schedule.segments || [];
  var slotColors = [];
  for (var slot = 0; slot < slots; slot++) {
    var midpoint = (slot + 0.5) / slots * 100;
    var slotColor = colors.track;
    for (var segmentIndex = 0; segmentIndex < segments.length; segmentIndex++) {
      var segment = segments[segmentIndex];
      var start = Number(segment.start);
      var end = start + Number(segment.width);
      if (midpoint >= start && midpoint < end) {
        slotColor = segment.color === "gray" ? colors.outage : colors.teal;
        break;
      }
    }
    if (slot === cursorSlot) slotColor = colors.text;
    slotColors.push(slotColor);
  }

  var runStart = 0;
  while (runStart < slots) {
    var runEnd = runStart + 1;
    while (runEnd < slots && slotColors[runEnd] === slotColors[runStart]) {
      runEnd++;
    }
    var piece = bar.addText(repeatText("━", runEnd - runStart));
    piece.font = Font.mediumSystemFont(8);
    piece.textColor = new Color(slotColors[runStart]);
    runStart = runEnd;
  }

  if (family !== "small" && schedule.ticks && schedule.ticks.length > 0) {
    panel.addSpacer(3);
    var ticks = panel.addStack();
    ticks.layoutHorizontally();
    for (var tickIndex = 0; tickIndex < schedule.ticks.length; tickIndex++) {
      if (tickIndex > 0) ticks.addSpacer();
      var tick = ticks.addText(schedule.ticks[tickIndex]);
      tick.font = Font.systemFont(7);
      tick.textColor = new Color(colors.muted);
    }
  }
}

function makeWidget(payload, errorMessage) {
  var widget = new ListWidget();
  var family = config.widgetFamily || "large";
  var isSmall = family === "small";

  widget.backgroundColor = new Color(colors.background);
  widget.setPadding(11, 12, 10, 12);
  widget.url = DASHBOARD_URL;
  widget.refreshAfterDate = new Date(Date.now() + 5 * 60 * 1000);

  var header = widget.addStack();
  header.layoutHorizontally();
  header.centerAlignContent();
  var title = header.addText("Deye Cloud  ·  Лугини 6.1");
  title.font = Font.boldSystemFont(12);
  title.textColor = new Color(colors.text);
  title.lineLimit = 1;
  header.addSpacer(4);

  var batteryPowered = false;
  if (payload && payload.gridOnline === false &&
      payload.battery && payload.battery.state === "discharge") {
    batteryPowered = true;
  }

  var statusText = "Світла немає";
  if (errorMessage) statusText = "Помилка";
  else if (payload && payload.gridOnline) statusText = "Світло є";
  else if (batteryPowered) statusText = "Від батареї";

  var status = header.addText(statusText);
  status.font = Font.semiboldSystemFont(9);
  var statusColor = colors.green;
  if (errorMessage) statusColor = colors.error;
  else if (batteryPowered) statusColor = colors.teal;
  status.textColor = new Color(statusColor);
  status.lineLimit = 1;

  if (errorMessage) {
    widget.addSpacer(10);
    var error = widget.addText(
      "Не вдалося завантажити дані. Перевірте інтернет і запустіть скрипт повторно."
    );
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
  var updated = widget.addText(
    "Оновлено: " + valueOr(payload.updatedAt, "—") +
    "  ·  Deye " + valueOr(payload.deyeTime, "—")
  );
  updated.font = Font.systemFont(8);
  updated.textColor = new Color(colors.muted);
  updated.rightAlignText();

  return widget;
}

async function main() {
  var payload = null;
  var errorMessage = null;

  try {
    payload = await loadPayload();
  } catch (error) {
    errorMessage = String(error);
    console.log("Deye widget refresh failed: " + errorMessage);
  }

  var widget = makeWidget(payload, errorMessage);
  if (config.runsInWidget) {
    Script.setWidget(widget);
  } else {
    await widget.presentLarge();
  }
  Script.complete();
}

main();
