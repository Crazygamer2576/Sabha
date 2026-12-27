package app.sabha.personal;

import android.content.Context;
import android.content.SharedPreferences;
import java.util.HashSet;
import java.util.Set;

final class FocusPrefs {
    static final String NAME = "sabha_focus_local_only";
    static final String ENABLED = "enabled";
    static final String PACKAGES = "chosen_packages";
    static final String START = "start_minute_ist";
    static final String END = "end_minute_ist";
    private FocusPrefs() {}
    static SharedPreferences get(Context context) { return context.getSharedPreferences(NAME, Context.MODE_PRIVATE); }
    static Set<String> packages(SharedPreferences prefs) {
        return new HashSet<>(prefs.getStringSet(PACKAGES, new HashSet<>()));
    }
}
