package app.sabha.personal;

import android.accessibilityservice.AccessibilityServiceInfo;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.os.Build;
import android.provider.Settings;
import android.view.accessibility.AccessibilityManager;
import androidx.appcompat.app.AlertDialog;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.json.JSONException;

/** All configuration stays on this Android device; no usage logs are captured. */
@CapacitorPlugin(name = "SabhaFocus")
public final class FocusPlugin extends Plugin {
    private boolean serviceEnabled() {
        AccessibilityManager manager = (AccessibilityManager) getContext().getSystemService(Context.ACCESSIBILITY_SERVICE);
        if (manager == null) return false;
        ComponentName wanted = new ComponentName(getContext(), FocusAccessibilityService.class);
        for (AccessibilityServiceInfo info : manager.getEnabledAccessibilityServiceList(AccessibilityServiceInfo.FEEDBACK_ALL_MASK)) {
            // Android may report short (.Service) or fully qualified component
            // strings. Compare the parsed components, not their text spelling.
            if (wanted.equals(ComponentName.unflattenFromString(info.getId()))) return true;
        }
        return false;
    }
    @PluginMethod public void getStatus(PluginCall call) {
        SharedPreferences prefs = FocusPrefs.get(getContext());
        JSObject result = new JSObject();
        result.put("enabled", prefs.getBoolean(FocusPrefs.ENABLED, false));
        result.put("serviceEnabled", serviceEnabled());
        result.put("safetyReady", FocusSafety.protectedPackages(getContext()) != null);
        result.put("startMinute", prefs.getInt(FocusPrefs.START, FocusPolicy.DEFAULT_START));
        result.put("endMinute", prefs.getInt(FocusPrefs.END, FocusPolicy.DEFAULT_END));
        result.put("packages", new JSArray(FocusPrefs.packages(prefs)));
        call.resolve(result);
    }
    @PluginMethod public void listApps(PluginCall call) {
        PackageManager pm = getContext().getPackageManager();
        Intent launchable = new Intent(Intent.ACTION_MAIN);
        launchable.addCategory(Intent.CATEGORY_LAUNCHER);
        List<ResolveInfo> handlers;
        try {
            if (Build.VERSION.SDK_INT >= 33)
                handlers = pm.queryIntentActivities(launchable, PackageManager.ResolveInfoFlags.of(0));
            else handlers = pm.queryIntentActivities(launchable, 0);
        } catch (RuntimeException error) {
            call.reject("Android could not list launchable apps. Focus remains unchanged.");return;
        }
        Set<String> critical = FocusSafety.protectedPackages(getContext());
        if (critical == null) {call.reject("Android could not verify that calls, alarms and Settings are exempt. Focus remains unavailable.");return;}
        Set<String> seen = new HashSet<>();
        List<JSObject> result = new ArrayList<>();
        for (ResolveInfo info : handlers) {
            if (info.activityInfo == null || info.activityInfo.packageName == null) continue;
            String pkg = info.activityInfo.packageName;
            if (!seen.add(pkg) || FocusPolicy.protectedPackage(pkg, critical)) continue;
            String label = String.valueOf(info.loadLabel(pm));
            JSObject app = new JSObject();app.put("packageName", pkg);app.put("label", label);
            result.add(app);
        }
        result.sort(Comparator.comparing(obj -> obj.getString("label", ""), String.CASE_INSENSITIVE_ORDER));
        JSObject response = new JSObject();response.put("apps", new JSArray(result));
        call.resolve(response);
    }
    /** Independent OFF switch: works even when app discovery, saved hours or the list fail. */
    @PluginMethod public void disableNow(PluginCall call) {
        SharedPreferences prefs = FocusPrefs.get(getContext());
        if (!prefs.edit().putBoolean(FocusPrefs.ENABLED, false).commit() ||
            prefs.getBoolean(FocusPrefs.ENABLED, true)) {
            call.reject("Android could not confirm that focus is OFF. Disable the service in Accessibility settings.");
            return;
        }
        JSObject result = new JSObject();result.put("enabled", false);call.resolve(result);
    }
    @PluginMethod public void configure(PluginCall call) {
        Boolean enabled = call.getBoolean("enabled");
        // Emergency off-switch must work even if discovery fails or an app was
        // uninstalled. Never make the owner find a valid list just to disable.
        if (Boolean.FALSE.equals(enabled)) {disableNow(call);return;}
        Integer start = call.getInt("startMinute"), end = call.getInt("endMinute");
        JSArray entries = call.getArray("packages");
        if (enabled == null || start == null || end == null || entries == null ||
            !FocusPolicy.validMinute(start) || !FocusPolicy.validMinute(end) || start.equals(end) || entries.length() > 100) {
            call.reject("Choose a valid IST window and no more than 100 apps. Same start and end is not a window.");return;
        }
        Set<String> critical = FocusSafety.protectedPackages(getContext());
        if (critical == null) {call.reject("Android could not verify that calls, alarms and Settings are exempt. Nothing was activated.");return;}
        Set<String> selected = new HashSet<>();
        PackageManager pm = getContext().getPackageManager();
        try {
            for (int i = 0; i < entries.length(); i++) {
                Object raw = entries.get(i);
                if (!(raw instanceof String)) {call.reject("Invalid app selection.");return;}
                String pkg = (String) raw;
                if (!pkg.matches("[A-Za-z0-9_]+(\\.[A-Za-z0-9_]+)+") ||
                    FocusPolicy.protectedPackage(pkg, critical) || pm.getLaunchIntentForPackage(pkg) == null) {
                    call.reject("Only installed, launchable, nonessential apps may be selected.");return;
                }
                selected.add(pkg);
            }
        } catch (JSONException error) {call.reject("Invalid app selection.");return;}
        if (enabled && selected.isEmpty()) {call.reject("Select at least one nonessential app first.");return;}
        if (enabled) {
            if (getActivity() == null) {call.reject("Android focus confirmation is unavailable.");return;}
            String details = "Only " + selected.size() + " selected nonessential app(s) may be returned to Home during " +
                String.format(java.util.Locale.ROOT, "%02d:%02d to %02d:%02d IST", start / 60, start % 60, end / 60, end % 60) +
                ". System dialer, alarm, emergency and Settings apps are excluded. Calls or alarms INSIDE a selected third-party app may still be interrupted. Do not select an app you need for them. You can disable this in Android Settings.\n\nPackages: " +
                String.join(", ", selected);
            getActivity().runOnUiThread(() -> new AlertDialog.Builder(getActivity())
                .setTitle("Enable optional Sabha focus?").setMessage(details)
                .setNegativeButton("Cancel", (dialog, which) -> call.reject("Focus choices were not changed."))
                .setPositiveButton("Save my choices", (dialog, which) -> persist(call, true, start, end, selected))
                .setOnCancelListener(dialog -> call.reject("Focus choices were not changed."))
                .show());
            return;
        }
    }
    private void persist(PluginCall call, boolean enabled, int start, int end, Set<String> selected) {
        boolean saved = FocusPrefs.get(getContext()).edit()
            .putBoolean(FocusPrefs.ENABLED, enabled)
            .putInt(FocusPrefs.START, start).putInt(FocusPrefs.END, end)
            .putStringSet(FocusPrefs.PACKAGES, selected).commit();
        if (!saved) {call.reject("Android could not save focus choices. Nothing was activated.");return;}
        getStatus(call);
    }
    @PluginMethod public void openAccessibilitySettings(PluginCall call) {
        try {getActivity().startActivity(new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS));call.resolve();}
        catch (RuntimeException e) {call.reject("Android could not open its Accessibility settings.");}
    }
}
