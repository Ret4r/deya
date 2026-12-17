package com.lughyny.deyewidget;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.util.Log;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class DeyeWidgetProvider extends AppWidgetProvider {
    public static final String ACTION_REFRESH = "com.lughyny.deyewidget.REFRESH";
    private static final String API_URL = "https://deya-eta.vercel.app/api/widget";
    private static final String TAG = "DeyeWidget";
    private static final int[] TIMELINE_IDS = {
            R.id.hour00, R.id.hour01, R.id.hour02, R.id.hour03, R.id.hour04, R.id.hour05,
            R.id.hour06, R.id.hour07, R.id.hour08, R.id.hour09, R.id.hour10, R.id.hour11,
            R.id.hour12, R.id.hour13, R.id.hour14, R.id.hour15, R.id.hour16, R.id.hour17,
            R.id.hour18, R.id.hour19, R.id.hour20, R.id.hour21, R.id.hour22, R.id.hour23
    };
    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] appWidgetIds) {
        refreshAsync(context, appWidgetIds, false);
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        super.onReceive(context, intent);
        if (ACTION_REFRESH.equals(intent.getAction())) {
            int[] ids = AppWidgetManager.getInstance(context)
                    .getAppWidgetIds(new ComponentName(context, DeyeWidgetProvider.class));
            refreshAsync(context, ids, true);
        }
    }

    private void refreshAsync(Context context, int[] ids, boolean force) {
        if (ids.length == 0) return;
        PendingResult result = goAsync();
        EXECUTOR.execute(() -> {
            try {
                JSONObject payload = fetchPayload(force);
                AppWidgetManager manager = AppWidgetManager.getInstance(context);
                for (int id : ids) {
                    manager.updateAppWidget(id, createViews(context, id, payload));
                }
            } catch (IOException | JSONException error) {
                Log.e(TAG, "Failed to refresh widget data", error);
            } finally {
                result.finish();
            }
        });
    }

    private JSONObject fetchPayload(boolean force) throws IOException, JSONException {
        String separator = API_URL.contains("?") ? "&" : "?";
        String query = force ? "refresh=1&" : "";
        URL url = new URL(API_URL + separator + query + "t=" + System.currentTimeMillis());
        HttpURLConnection connection = (HttpURLConnection) url.openConnection();
        connection.setRequestMethod("GET");
        connection.setConnectTimeout(10000);
        connection.setReadTimeout(10000);
        connection.setRequestProperty("Accept", "application/json");
        try {
            int status = connection.getResponseCode();
            if (status < 200 || status >= 300) {
                throw new IOException("Widget API returned HTTP " + status);
            }
            try (InputStream input = connection.getInputStream();
                 BufferedReader reader = new BufferedReader(
                         new InputStreamReader(input, StandardCharsets.UTF_8))) {
                StringBuilder body = new StringBuilder();
                String line;
                while ((line = reader.readLine()) != null) body.append(line);
                return new JSONObject(body.toString());
            }
        } finally {
            connection.disconnect();
        }
    }

    private RemoteViews createViews(Context context, int appWidgetId, JSONObject data) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_deye);
        JSONObject battery = data.optJSONObject("battery");
        JSONObject schedule = data.optJSONObject("schedule");
        boolean gridOnline = data.optBoolean("gridOnline", false);
        boolean discharging = battery != null && "discharge".equals(battery.optString("state"));
        boolean batteryPowered = !gridOnline && discharging;
        int soc = Math.max(0, Math.min(100, data.optInt("soc", 0)));

        views.setTextViewText(R.id.title, schedule == null
                ? "Лугини • 6.1"
                : schedule.optString("provider", "Лугини") + " • " + schedule.optString("queue", "6.1"));
        views.setTextViewText(R.id.gridStatus, gridOnline
                ? "Світло є"
                : batteryPowered ? "Від батареї" : "Світла немає");
        views.setTextViewText(R.id.socValue, soc + "%");
        views.setProgressBar(R.id.socProgress, 100, soc, false);
        views.setTextViewText(R.id.houseValue, "⌂ Будинок  " + numberOrDash(data, "housePowerW") + " Вт");
        views.setTextViewText(R.id.gridValue, "⚡ Мережа  " + numberOrDash(data, "gridPowerW") + " Вт");
        views.setTextViewText(R.id.solarValue, "☀ Ген. " + numberOrDash(data, "solarPowerW")
                + " Вт · " + data.optString("solarDailyKwh", "0,0") + " кВт·год");
        String batteryState = discharging ? "Віддає" : "Заряд";
        int batteryPower = battery == null ? 0 : battery.optInt("powerW", 0);
        views.setTextViewText(R.id.batteryValue, "🔋 " + batteryState + "  " + batteryPower + " Вт");
        views.setTextViewText(R.id.temperatures,
                "Інв " + numberOrDash(data, "inverterTempC") + "° · АКБ "
                        + numberOrDash(data, "batteryTempC") + "° · "
                        + numberOrDash(data, "gridVoltageV") + " В · "
                        + data.optString("gridFreqHz", "—") + " Гц");

        if (schedule != null) {
            String status = schedule.optString("statusText", "Графік недоступний");
            String countdown = schedule.optString("countdown", "");
            views.setTextViewText(R.id.scheduleStatus,
                    countdown.isEmpty() ? status : status + " · " + countdown);
            colorTimeline(views, schedule.optJSONArray("segments"));
        } else {
            views.setTextViewText(R.id.scheduleStatus, "Графік недоступний");
            colorTimeline(views, null);
        }
        views.setTextViewText(R.id.updatedAt, "Оновлено: " + data.optString("updatedAt", "—"));

        Intent refreshIntent = new Intent(context, DeyeWidgetProvider.class).setAction(ACTION_REFRESH);
        PendingIntent refreshPendingIntent = PendingIntent.getBroadcast(
                context, appWidgetId, refreshIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        views.setOnClickPendingIntent(R.id.refresh, refreshPendingIntent);
        views.setOnClickPendingIntent(R.id.widgetRoot, refreshPendingIntent);
        return views;
    }

    private String numberOrDash(JSONObject data, String key) {
        return data.has(key) && !data.isNull(key) ? data.optString(key) : "—";
    }

    private void colorTimeline(RemoteViews views, JSONArray segments) {
        for (int hour = 0; hour < TIMELINE_IDS.length; hour++) {
            double midpoint = (hour + 0.5) * 100.0 / TIMELINE_IDS.length;
            int color = Color.rgb(89, 216, 198);
            if (segments != null) {
                for (int index = 0; index < segments.length(); index++) {
                    JSONObject segment = segments.optJSONObject(index);
                    if (segment == null) continue;
                    double start = segment.optDouble("start", -1);
                    double width = segment.optDouble("width", 0);
                    if (midpoint >= start && midpoint < start + width) {
                        if ("gray".equals(segment.optString("color"))) {
                            color = Color.rgb(72, 86, 106);
                        }
                        break;
                    }
                }
            }
            views.setInt(TIMELINE_IDS[hour], "setBackgroundColor", color);
        }
    }
}
