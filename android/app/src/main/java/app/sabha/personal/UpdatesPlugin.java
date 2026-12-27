package app.sabha.personal;

import android.app.Activity;
import android.content.pm.PackageInfo;
import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** One no-argument, user-triggered check. Never exposes a URL, path or key to web code.
 * Website bundles stage for the next launch; APKs always need extra approvals. */
@CapacitorPlugin(name="SabhaUpdates")
public class UpdatesPlugin extends Plugin {
    /** Read this installed APK's actual package version. Never trust a website
     * or a downloaded catalog to tell us whether an app is installed. */
    @PluginMethod public void installed(PluginCall call) {
        final Activity activity=getActivity();
        if(activity==null){call.reject("Installed Android version is unavailable.");return;}
        try {
            PackageInfo info=activity.getPackageManager().getPackageInfo(activity.getPackageName(),0);
            long code=Build.VERSION.SDK_INT>=28?info.getLongVersionCode():info.versionCode;
            if(code<1||code>1_000_000_000L)throw new IllegalStateException("Invalid installed version");
            JSObject result=new JSObject();
            result.put("platform","android");
            result.put("versionCode",code);
            result.put("versionName",info.versionName==null?"unknown":info.versionName);
            call.resolve(result);
        }catch(Exception error){call.reject("Installed Android version could not be read.");}
    }
    @PluginMethod public void check(PluginCall call) {
        final Activity activity=getActivity();
        if(activity==null){call.reject("Android update check is unavailable.");return;}
        new Thread(()->{
            String website=SiteUpdate.checkForUpdate(activity.getApplicationContext());
            String nativeApk=GitHubApkUpdate.configured()
                ?GitHubApkUpdate.checkAndPrompt(activity)
                :NativeUpdate.checkAndPrompt(activity);
            JSObject result=new JSObject();
            result.put("website",website);result.put("nativeApp",nativeApk);
            call.resolve(result);
        },"Sabha-manual-update-check").start();
    }
}
