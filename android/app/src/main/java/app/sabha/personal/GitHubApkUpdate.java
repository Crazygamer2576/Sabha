package app.sabha.personal;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.ColorDrawable;
import android.view.LayoutInflater;
import android.view.View;
import android.view.Window;
import android.widget.Button;
import android.widget.ProgressBar;
import android.widget.TextView;
import androidx.core.content.FileProvider;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicBoolean;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;

/** Optional public GitHub Releases APK channel. No URL exists in unconfigured
 * builds. Never installs silently: compare version, SHA-256, package, version
 * and the installed APK's signing certificate before asking Android to update.
 * Web/Netlify UI staging and the older, separately signed store feed are kept.
 */
final class GitHubApkUpdate {
    private GitHubApkUpdate() {}
    private static final String REPO=BuildConfig.SABHA_GITHUB_RELEASE_REPO;
    private static final int MAX_APK=100_000_000;
    private static final AtomicBoolean BUSY=new AtomicBoolean(false);
    private static final AtomicBoolean PROMPT_VISIBLE=new AtomicBoolean(false);
    private static final String HASH="[0-9a-f]{64}";
    private static final String VERSION="[0-9]{1,4}\\.[0-9]{1,4}\\.[0-9]{1,4}";

    static boolean configured(){return REPO!=null&&REPO.matches("[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+");}
    static final class Asset {
        final String url,sha256;final int size;
        Asset(String url,String sha256,int size){this.url=url;this.sha256=sha256;this.size=size;}
    }
    static final class Feed {
        final String version,changelog;final int code;final Asset arm64,arm32;
        Feed(String version,String changelog,int code,Asset arm64,Asset arm32){
            this.version=version;this.changelog=changelog;this.code=code;this.arm64=arm64;this.arm32=arm32;
        }
        Asset forAbi(String[] supported){
            for(String abi:supported){
                if("arm64-v8a".equals(abi))return arm64;
                if("armeabi-v7a".equals(abi))return arm32;
            }
            return null; // Never offer an APK for an unsupported CPU.
        }
    }
    private static int[] components(String name) throws IOException {
        if(name==null||!(name.matches(VERSION+"(-[A-Za-z0-9._-]+)?") ||
            name.matches("[0-9]{1,4}\\.[0-9]{1,4}(-[A-Za-z0-9._-]+)?")))
            throw new IOException("Invalid installed or offered version");
        String[] parts=name.split("-",2)[0].split("\\.");
        return new int[]{Integer.parseInt(parts[0]),Integer.parseInt(parts[1]),
            parts.length==3?Integer.parseInt(parts[2]):0};
    }
    /** Stable semver is newer than the same-numbered local test prerelease. */
    static boolean newer(String remote,String installed) throws IOException {
        int[] a=components(remote),b=components(installed);
        for(int i=0;i<3;i++)if(a[i]!=b[i])return a[i]>b[i];
        return !remote.contains("-")&&installed.contains("-");
    }
    static Feed parse(String json,String repo,String installedVersion,long installedCode) throws Exception {
        if(json==null||json.length()>16_384||repo==null||!repo.matches("[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+"))
            throw new IOException("Invalid release metadata");
        JSONObject o=new JSONObject(json);
        if(o.length()!=8||!"app.sabha.personal".equals(o.getString("package")))
            throw new IOException("Invalid release package or fields");
        String version=o.getString("version"),notes=o.getString("changelog");
        if(!version.matches(VERSION)||notes.length()>3000||notes.isEmpty())throw new IOException("Invalid release version or notes");
        long code=o.getLong("versionCode");
        if(!(o.get("versionCode") instanceof Number)||code<1||code>1_000_000_000L)
            throw new IOException("Invalid release build number");
        Asset a=asset(o,repo,version,"arm64-v8a","arm64_url");
        Asset b=asset(o,repo,version,"armeabi-v7a","arm32_url");
        if(code<=installedCode||!newer(version,installedVersion))return null;
        return new Feed(version,notes,(int)code,a,b);
    }
    private static Asset asset(JSONObject o,String repo,String version,String abi,String key) throws Exception {
        String name="sabha-"+abi+".apk";
        String url=o.getString(key);
        String expected="https://github.com/"+repo+"/releases/download/v"+version+"/"+name;
        JSONObject hashes=o.getJSONObject("sha256"),sizes=o.getJSONObject("size");
        String sha=hashes.getString(abi);
        long size=sizes.getLong(abi);
        if(hashes.length()!=2||sizes.length()!=2||!url.equals(expected)||
            !sha.matches(HASH)||size<1||size>MAX_APK||!(sizes.get(abi) instanceof Number))
            throw new IOException("Invalid architecture-specific APK");
        return new Asset(url,sha,(int)size);
    }
    private static boolean allowedRedirect(URL url,String repo,boolean assetCdn) {
        if(!"https".equalsIgnoreCase(url.getProtocol())||url.getUserInfo()!=null||
            url.getRef()!=null||(url.getPort()!=-1&&url.getPort()!=443))return false;
        String host=url.getHost().toLowerCase(Locale.ROOT);
        if("github.com".equals(host)){
            String path=url.getPath();
            return url.getQuery()==null && (path.equals("/"+repo+"/releases/latest/download/version.json") ||
                path.startsWith("/"+repo+"/releases/download/v"));
        }
        return assetCdn && ("release-assets.githubusercontent.com".equals(host)||
            "objects.githubusercontent.com".equals(host));
    }
    private static HttpsURLConnection open(String address,String repo) throws Exception {
        URL url=new URL(address);boolean reachedGithub=false;
        for(int hop=0;hop<5;hop++){
            if(!allowedRedirect(url,repo,reachedGithub))throw new IOException("Release URL left the pinned host");
            if("github.com".equalsIgnoreCase(url.getHost()))reachedGithub=true;
            HttpsURLConnection c=(HttpsURLConnection)url.openConnection();
            c.setInstanceFollowRedirects(false);c.setConnectTimeout(8000);c.setReadTimeout(15000);
            c.setUseCaches(false);
            int status=c.getResponseCode();
            if(status==200)return c;
            if(status==301||status==302||status==303||status==307||status==308){
                String target=c.getHeaderField("Location");c.disconnect();
                if(target==null)throw new IOException("Missing release redirect");
                url=new URL(url,target);continue;
            }
            c.disconnect();throw new IOException("Release not available");
        }
        throw new IOException("Too many release redirects");
    }
    private static byte[] read(InputStream stream,int max) throws IOException {
        try(InputStream in=stream;ByteArrayOutputStream out=new ByteArrayOutputStream()){
            byte[] buf=new byte[4096];int n;
            while((n=in.read(buf))!=-1){
                if(out.size()+n>max)throw new IOException("Release metadata too large");
                out.write(buf,0,n);
            }
            return out.toByteArray();
        }
    }
    private static String hash(File f) throws Exception {
        MessageDigest md=MessageDigest.getInstance("SHA-256");
        try(InputStream in=new FileInputStream(f)){
            byte[] buf=new byte[8192];int n;while((n=in.read(buf))!=-1)md.update(buf,0,n);
        }
        StringBuilder sb=new StringBuilder(64);
        for(byte b:md.digest())sb.append(String.format(Locale.ROOT,"%02x",b&255));
        return sb.toString();
    }
    @SuppressWarnings("deprecation")
    private static PackageInfo info(PackageManager pm,String file,int flags) throws Exception {
        PackageInfo result=file==null?pm.getPackageInfo("app.sabha.personal",flags):pm.getPackageArchiveInfo(file,flags);
        if(result==null)throw new IOException("APK package unreadable");return result;
    }
    @SuppressWarnings("deprecation")
    private static Signature[] signers(PackageInfo info){
        return Build.VERSION.SDK_INT>=28 ? (info.signingInfo==null?null:info.signingInfo.getApkContentsSigners()) : info.signatures;
    }
    @SuppressWarnings("deprecation")
    private static long code(PackageInfo info){return Build.VERSION.SDK_INT>=28?info.getLongVersionCode():info.versionCode;}
    private static void verify(Activity activity,File apk,Feed feed,Asset asset) throws Exception {
        if(!apk.isFile()||apk.length()!=asset.size||!asset.sha256.equals(hash(apk)))
            throw new IOException("APK does not match release checksum");
        PackageManager pm=activity.getPackageManager();
        int flags=Build.VERSION.SDK_INT>=28?PackageManager.GET_SIGNING_CERTIFICATES:PackageManager.GET_SIGNATURES;
        PackageInfo installed=info(pm,null,flags),candidate=info(pm,apk.getAbsolutePath(),flags);
        if(!activity.getPackageName().equals(candidate.packageName)||code(candidate)!=feed.code||
            !feed.version.equals(candidate.versionName)||code(candidate)<=code(installed))
            throw new IOException("APK is not a newer Sabha package");
        Signature[] old=signers(installed),next=signers(candidate);
        if(old==null||next==null||old.length!=1||next.length!=1||
            !MessageDigest.isEqual(old[0].toByteArray(),next[0].toByteArray()))
            throw new IOException("APK signer does not match installed Sabha");
    }
    private interface Progress {void report(int percent);boolean cancelled();}
    private static File stage(Activity activity,Feed feed,Asset asset,Progress progress) throws Exception {
        File dir=new File(activity.getCacheDir(),"apk-updates");
        if(!dir.isDirectory()&&!dir.mkdirs())throw new IOException("Cannot create update cache");
        File file=new File(dir,"sabha-v"+feed.code+".apk");
        try{verify(activity,file,feed,asset);progress.report(100);return file;}
        catch(Exception invalid){if(file.exists()&&!file.delete())throw new IOException("Cannot remove invalid cached APK");}
        File part=new File(dir,"sabha-v"+feed.code+".partial");
        if(part.exists()&&!part.delete())throw new IOException("Cannot remove partial APK");
        try{
            HttpsURLConnection c=open(asset.url,REPO);
            try(InputStream in=c.getInputStream();FileOutputStream out=new FileOutputStream(part)){
                long claimed=c.getContentLengthLong();
                if(claimed>asset.size)throw new IOException("Download exceeds release size");
                byte[] buf=new byte[32*1024];int n,total=0,last=-1;
                MessageDigest md=MessageDigest.getInstance("SHA-256");
                while((n=in.read(buf))!=-1){
                    if(progress.cancelled())throw new IOException("Download cancelled");
                    total+=n;if(total>asset.size)throw new IOException("APK exceeds release size");
                    out.write(buf,0,n);md.update(buf,0,n);
                    int pct=(int)((long)total*100/asset.size);
                    if(pct!=last){progress.report(pct);last=pct;}
                }
                out.getFD().sync();
                StringBuilder actual=new StringBuilder(64);
                for(byte b:md.digest())actual.append(String.format(Locale.ROOT,"%02x",b&255));
                if(total!=asset.size||!asset.sha256.equals(actual.toString()))
                    throw new IOException("APK download failed SHA-256 verification");
            }finally{c.disconnect();}
            if(progress.cancelled())throw new IOException("Download cancelled");
            if(!part.renameTo(file))throw new IOException("Cannot finalize APK");
            verify(activity,file,feed,asset);return file;
        }catch(Exception failure){part.delete();file.delete();throw failure;}
    }
    private static void onUi(Activity activity,Runnable action){
        activity.runOnUiThread(()->{
            if(!activity.isFinishing()&&!activity.isDestroyed())action.run();
        });
    }
    private static void install(Activity activity,File apk){
        if(!apk.isFile())return;
        try{
            if(Build.VERSION.SDK_INT>=26&&!activity.getPackageManager().canRequestPackageInstalls()){
                new AlertDialog.Builder(activity).setTitle("Allow Sabha to install updates")
                    .setMessage("Android needs one-time permission to install APKs from Sabha. After allowing it, return and tap Check for updates again. Do not uninstall Sabha.")
                    .setNegativeButton("Later",null).setPositiveButton("Open Android settings",(d,w)->
                        activity.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                            Uri.parse("package:"+activity.getPackageName())))).show();
                return;
            }
            Uri uri=FileProvider.getUriForFile(activity,activity.getPackageName()+".fileprovider",apk);
            Intent intent=new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(uri,"application/vnd.android.package-archive");
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            activity.startActivity(intent); // OS requires the owner's final consent.
        }catch(Exception error){
            new AlertDialog.Builder(activity).setTitle("Android installer unavailable")
                .setMessage("The APK remains in Sabha's private update cache. No app data was cleared.")
                .setPositiveButton("OK",null).show();
        }
    }
    /** A soft, legible progress sheet, not a constantly changing dialog title.
     * Only presentation changes: stage() still verifies SHA-256, package and
     * installed signer, and Android still asks permission before installation. */
    private static void download(Activity activity,Feed feed,Asset asset){
        AtomicBoolean cancelled=new AtomicBoolean(false);
        View content=LayoutInflater.from(activity).inflate(R.layout.sabha_update_download,null);
        ProgressBar bar=content.findViewById(R.id.sabha_update_bar);
        TextView version=content.findViewById(R.id.sabha_update_version);
        TextView status=content.findViewById(R.id.sabha_update_status);
        TextView value=content.findViewById(R.id.sabha_update_percent);
        Button cancel=content.findViewById(R.id.sabha_update_cancel);
        TextView nextStep=content.findViewById(R.id.sabha_update_next_step);
        // Match the owner's approved warm update preview. Fonts are local;
        // a missing font must never prevent a verified APK from updating.
        try{
            Typeface body=Typeface.createFromAsset(activity.getAssets(),"fonts/space-grotesk-regular.ttf");
            Typeface strong=Typeface.createFromAsset(activity.getAssets(),"fonts/space-grotesk-semibold.ttf");
            content.<TextView>findViewById(R.id.sabha_update_title).setTypeface(strong);
            content.<TextView>findViewById(R.id.sabha_update_notice).setTypeface(body);
            version.setTypeface(body);status.setTypeface(body);nextStep.setTypeface(body);
            cancel.setTypeface(strong);value.setTypeface(strong);
        }catch(RuntimeException ignored){/* keep platform typeface rather than blocking a verified update */}
        version.setText(String.format(Locale.ROOT,"Version %s · %.1f MB",feed.version,asset.size/1048576.0));
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        AlertDialog dialog=new AlertDialog.Builder(activity).setView(content).create();
        cancel.setOnClickListener(v->{cancelled.set(true);dialog.dismiss();});
        dialog.setOnCancelListener(d->cancelled.set(true));
        dialog.show();
        Window window=dialog.getWindow();
        if(window!=null)window.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
        new Thread(()->{
            try{
                File apk=stage(activity,feed,asset,new Progress(){
                    public void report(int percent){activity.runOnUiThread(()->{
                        if(!dialog.isShowing()||cancelled.get())return;
                        int shown=Math.max(0,Math.min(100,percent));
                        if(Build.VERSION.SDK_INT>=24)bar.setProgress(shown,true);
                        else bar.setProgress(shown);
                        value.setText(String.format(Locale.ROOT,"%d%%",shown));
                        String phase=shown>=100?"Checking your download…":"Downloading your update…";
                        if(!phase.contentEquals(status.getText()))status.setText(phase);
                        nextStep.setText(shown>=100?"Verifying before install":"File check comes next");
                    });}
                    public boolean cancelled(){return cancelled.get();}
                });
                if(cancelled.get())return;
                onUi(activity,()->{
                    // Cancellation may happen after the worker finishes but
                    // before its installer handoff reaches the UI thread.
                    if(cancelled.get())return;
                    dialog.dismiss();install(activity,apk);
                });
            }catch(Exception error){
                if(cancelled.get())return;
                onUi(activity,()->{if(cancelled.get())return;dialog.dismiss();new AlertDialog.Builder(activity)
                    .setTitle("Update not installed")
                    .setMessage("Download or APK verification failed. The installed Sabha app and its data are unchanged.")
                    .setPositiveButton("OK",null).show();});
            }finally{if(cancelled.get())activity.runOnUiThread(dialog::dismiss);}
        },"Sabha-GitHub-APK-download").start();
    }
    /** The offer shows the exact, bounded feed changelog as plain text. It
     * never substitutes the sample bullets from a design mockup. */
    private static void offer(Activity activity,Feed feed,Asset asset){
        View content=LayoutInflater.from(activity).inflate(R.layout.sabha_update_offer,null);
        TextView notes=content.findViewById(R.id.sabha_offer_notes);
        TextView version=content.findViewById(R.id.sabha_offer_version);
        Button later=content.findViewById(R.id.sabha_offer_later);
        Button update=content.findViewById(R.id.sabha_offer_update);
        notes.setText(feed.changelog); // No HTML or generated claims; user can scroll the real notes.
        version.setText(String.format(Locale.ROOT,"Sabha %s · %.1f MB",feed.version,asset.size/1048576.0));
        try{
            Typeface body=Typeface.createFromAsset(activity.getAssets(),"fonts/space-grotesk-regular.ttf");
            Typeface strong=Typeface.createFromAsset(activity.getAssets(),"fonts/space-grotesk-semibold.ttf");
            notes.setTypeface(body);version.setTypeface(body);
            content.<TextView>findViewById(R.id.sabha_offer_eyebrow).setTypeface(strong);
            content.<TextView>findViewById(R.id.sabha_offer_title).setTypeface(strong);
            content.<TextView>findViewById(R.id.sabha_offer_safety).setTypeface(body);
            later.setTypeface(strong);update.setTypeface(strong);
        }catch(RuntimeException ignored){/* native sans-serif remains legible */}
        AlertDialog dialog=new AlertDialog.Builder(activity).setView(content).create();
        dialog.setOnDismissListener(d->PROMPT_VISIBLE.set(false));
        later.setOnClickListener(v->dialog.dismiss());
        update.setOnClickListener(v->{dialog.dismiss();download(activity,feed,asset);});
        dialog.show();
        Window window=dialog.getWindow();
        if(window!=null)window.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
    }
    /** Background thread only. Called at startup or by the Settings button. */
    static String checkAndPrompt(Activity activity){
        if(!configured())return "disabled";
        if(PROMPT_VISIBLE.get()||!BUSY.compareAndSet(false,true))return "checking";
        try{
            PackageInfo installed=info(activity.getPackageManager(),null,0);
            String url="https://github.com/"+REPO+"/releases/latest/download/version.json";
            HttpsURLConnection c=open(url,REPO);
            byte[] raw;
            try{raw=read(c.getInputStream(),16_384);}finally{c.disconnect();}
            Feed feed=parse(new String(raw,StandardCharsets.UTF_8),REPO,installed.versionName,code(installed));
            if(feed==null)return "current";
            Asset asset=feed.forAbi(Build.SUPPORTED_ABIS);
            if(asset==null)return "unavailable";
            onUi(activity,()->{
                if(!activity.hasWindowFocus()||!PROMPT_VISIBLE.compareAndSet(false,true))return;
                try{offer(activity,feed,asset);}
                catch(RuntimeException error){PROMPT_VISIBLE.set(false);}
            });
            return "offered";
        }catch(Exception error){return "unavailable";}
        finally{BUSY.set(false);}
    }
}
