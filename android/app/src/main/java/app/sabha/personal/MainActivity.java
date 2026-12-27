package app.sabha.personal;

import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import java.io.File;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(FocusPlugin.class);
        registerPlugin(UpdatesPlugin.class);
        registerPlugin(WidgetsPlugin.class);
        registerPlugin(RemindersPlugin.class);
        // Hardware-backed, per-operation proof; only the server can write a receipt.
        registerPlugin(BiometricProof.class);
        registerPlugin(BiometricVault.class);
        super.onCreate(savedInstanceState);
        if(bridge!=null){
            // Capacitor serves cached files under the SAME https://localhost
            // origin, so private original-app localStorage is not migrated or
            // silently abandoned by a website UI update.
            File cached=SiteUpdate.currentCached(getApplicationContext());
            if(cached!=null)bridge.setServerBasePath(cached.getAbsolutePath());
            // Stage only; never reload while the owner may be drafting.
            new Thread(()->SiteUpdate.checkForUpdate(getApplicationContext()),"Sabha-site-update").start();
            // Non-blocking public release lookup after launch. Unconfigured
            // builds make no request or prompt. No APK download until Update
            // is tapped; Android always asks separately before installation.
            if(GitHubApkUpdate.configured())new Handler(Looper.getMainLooper()).postDelayed(()->{
                if(!isFinishing()&&!isDestroyed())new Thread(()->
                    GitHubApkUpdate.checkAndPrompt(this),"Sabha-GitHub-update-check").start();
            },2500);
        }
    }
}
