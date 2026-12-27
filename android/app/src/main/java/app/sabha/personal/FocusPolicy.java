package app.sabha.personal;

import java.util.Collections;
import java.util.HashSet;
import java.util.Set;
import java.util.Locale;

/** Pure safety rule for the optional, owner-controlled Android focus helper. */
public final class FocusPolicy {
    private FocusPolicy() {}
    public static final int DEFAULT_START = 21 * 60 + 30;
    public static final int DEFAULT_END = 5 * 60 + 30;

    private static final Set<String> NEVER_BLOCK;
    static {
        HashSet<String> safe = new HashSet<>();
        Collections.addAll(safe,
            "android", "app.sabha.personal", "com.android.systemui", "com.android.settings",
            "com.android.phone", "com.android.server.telecom", "com.android.dialer",
            "com.google.android.dialer", "com.samsung.android.dialer", "com.android.emergency",
            "com.google.android.apps.safetyhub", "com.android.contacts", "com.google.android.contacts",
            "com.android.deskclock", "com.google.android.deskclock", "com.sec.android.app.clockpackage"
        );
        NEVER_BLOCK = Collections.unmodifiableSet(safe);
    }
    public static boolean validMinute(int minute) { return minute >= 0 && minute < 24 * 60; }
    public static boolean inWindow(int minute, int start, int end) {
        if (!validMinute(minute) || !validMinute(start) || !validMinute(end) || start == end) return false;
        if (start < end) return minute >= start && minute < end;
        return minute >= start || minute < end; // 21:30 to 05:30 crosses midnight.
    }
    public static boolean protectedPackage(String packageName, Set<String> deviceCritical) {
        if (packageName == null || packageName.isEmpty()) return true;
        String name = packageName.toLowerCase(Locale.ROOT);
        return NEVER_BLOCK.contains(name) || name.contains(".emergency") || name.contains(".sos") ||
            name.contains(".dialer") || name.contains(".alarm") || name.contains(".clock") ||
            name.contains(".settings") || name.contains(".telecom") || name.contains(".phone") ||
            name.contains(".contacts") || (deviceCritical != null && deviceCritical.contains(packageName));
    }
    public static boolean shouldReturnHome(boolean enabled, String packageName, Set<String> chosen,
                                           Set<String> deviceCritical, int minute, int start, int end) {
        return enabled && deviceCritical != null && chosen != null && chosen.contains(packageName) &&
            !protectedPackage(packageName, deviceCritical) && inWindow(minute, start, end);
    }
}
