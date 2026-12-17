# iOS Scriptable widget

1. Install **Scriptable** from the App Store.
2. Create a script in Scriptable and paste the contents of `DeyeWidget.js`.
3. Run it once in Scriptable to confirm the API loads and preview the large widget.
4. On the Home Screen, long-press an empty area, tap **+**, choose **Scriptable**, and add the **large** widget.
5. Long-press the new widget, choose **Edit Widget**, and select the `DeyeWidget` script.

Choose the **large** size to show the full dashboard layout: battery level, house/grid/solar/battery readings, temperatures, and the outage schedule with its timeline. The script loads live data from `https://deya-eta.vercel.app/api/widget` and links to the dashboard when tapped. It requests a refresh after five minutes, but iOS decides when widgets actually refresh and may delay it to save battery.
