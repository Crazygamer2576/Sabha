package app.sabha.personal;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.AlarmClock;
import android.provider.Settings;
import android.telecom.TelecomManager;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/** Exempt platform, launcher, dialer, alarm and emergency-capable apps. */
final class FocusSafety {
    private FocusSafety() {}
    static Set<String> protectedPackages(Context context) {
        Set<String> result = new HashSet<>();
        result.add(context.getPackageName());
        PackageManager pm = context.getPackageManager();
        Intent home = new Intent(Intent.ACTION_MAIN);
        home.addCategory(Intent.CATEGORY_HOME);
        boolean safe = addHandlers(pm, home, result);
        safe &= addHandlers(pm, new Intent(Intent.ACTION_DIAL, Uri.parse("tel:112")), result);
        safe &= addHandlers(pm, new Intent(AlarmClock.ACTION_SHOW_ALARMS), result);
        safe &= addHandlers(pm, new Intent(AlarmClock.ACTION_SET_ALARM), result);
        safe &= addHandlers(pm, new Intent(Settings.ACTION_SETTINGS), result);
        try {
            TelecomManager telecom = (TelecomManager) context.getSystemService(Context.TELECOM_SERVICE);
            if (telecom != null && telecom.getDefaultDialerPackage() != null)
                result.add(telecom.getDefaultDialerPackage());
            else safe = false; // Unknown default dialer: do not interrupt any app.
        } catch (RuntimeException ignored) {
            safe = false;
        }
        // Fail closed: do not interrupt anything if platform safety discovery failed.
        return safe ? result : null;
    }
    private static boolean addHandlers(PackageManager pm, Intent intent, Set<String> out) {
        try {
            List<ResolveInfo> list;
            if (Build.VERSION.SDK_INT >= 33)
                list = pm.queryIntentActivities(intent, PackageManager.ResolveInfoFlags.of(0));
            else list = pm.queryIntentActivities(intent, 0);
            int found = 0;
            for (ResolveInfo info : list)
                if (info.activityInfo != null && info.activityInfo.packageName != null) {
                    out.add(info.activityInfo.packageName);
                    found++;
                }
            // Package visibility/OEM changes may hide a critical app. An empty
            // answer is NOT evidence that interrupting selected apps is safe.
            return found > 0;
        } catch (RuntimeException ignored) {
            return false; // Discovery failure must not grant blocking authority.
        }
    }
}
