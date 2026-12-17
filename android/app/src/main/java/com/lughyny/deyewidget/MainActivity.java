package com.lughyny.deyewidget;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.Gravity;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

public class MainActivity extends Activity {
    private static final String DASHBOARD_URL = "https://deya-eta.vercel.app/";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER);
        root.setPadding(24, 24, 24, 24);
        root.setBackgroundColor(Color.rgb(7, 16, 29));

        TextView title = new TextView(this);
        title.setText("Deye • Лугини 6.1");
        title.setTextColor(Color.WHITE);
        title.setTextSize(22);
        title.setGravity(Gravity.CENTER);
        root.addView(title, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        TextView instructions = new TextView(this);
        instructions.setText("Додайте віджет на головний екран: затисніть порожнє місце → Віджети → Deye • Лугини.");
        instructions.setTextColor(Color.LTGRAY);
        instructions.setTextSize(15);
        instructions.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams textParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        textParams.setMargins(0, 20, 0, 20);
        root.addView(instructions, textParams);

        Button openButton = new Button(this);
        openButton.setText("Відкрити панель");
        openButton.setOnClickListener(view ->
                startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(DASHBOARD_URL))));
        root.addView(openButton);

        Button refreshButton = new Button(this);
        refreshButton.setText("Оновити віджет");
        refreshButton.setOnClickListener(view ->
                sendBroadcast(new Intent(this, DeyeWidgetProvider.class)
                        .setAction(DeyeWidgetProvider.ACTION_REFRESH)));
        root.addView(refreshButton);

        setContentView(root);
    }
}
