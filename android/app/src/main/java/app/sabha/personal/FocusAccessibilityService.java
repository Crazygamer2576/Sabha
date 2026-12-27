package app.sabha.personal;

import android.accessibilityservice.AccessibilityService;
import android.content.SharedPreferences;
import android.os.SystemClock;
import android.view.accessibility.AccessibilityEvent;
import java.time.LocalTime;
import java.time.ZoneId;
import java.util.Set;

/**
 * Opt-in best-effort app interruption. No screen contents, text, camera frames,
 * call details or browsing history are read or uploaded. Users explicitly
 * enable this service in Android Settings and can turn it off at any time.
 */
public final class FocusAccessibilityService extends AccessibilityService {
    private long lastHomeAt = 0;
    @Override public void onAccessibilityEvent(AccessibilityEvent event) {
        if (event == null || event.getEventType() != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED ||
            event.getPackageName() == null) return;
        SharedPreferences prefs = FocusPrefs.get(this);
        if (!prefs.getBoolean(FocusPrefs.ENABLED, false)) return;
        Set<String> chosen = FocusPrefs.packages(prefs);
        if (chosen.isEmpty()) return;
        String opened = event.getPackageName().toString();
        int start = prefs.getInt(FocusPrefs.START, FocusPolicy.DEFAULT_START);
        int end = prefs.getInt(FocusPrefs.END, FocusPolicy.DEFAULT_END);
        LocalTime now = LocalTime.now(ZoneId.of("Asia/Kolkata"));
        int minute = now.getHour() * 60 + now.getMinute();
        if (!FocusPolicy.shouldReturnHome(true, opened, chosen,
              FocusSafety.protectedPackages(this), minute, start, end)) return;
        long elapsed = SystemClock.elapsedRealtime();
        if (elapsed - lastHomeAt < 750) return; // Avoid event loops on OEM launchers.
        lastHomeAt = elapsed;
        performGlobalAction(GLOBAL_ACTION_HOME);
    }
    @Override public void onInterrupt() { /* no captured data to discard */ }
}
