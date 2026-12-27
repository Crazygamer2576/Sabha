package app.sabha.personal;

import android.content.Context;
import android.content.SharedPreferences;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Best-effort website updates without changing Capacitor's https://localhost
 * storage origin. Fetch from one pinned HTTPS site, validate EVERY asset, and
 * switch the local server base path only on a later cold start. Offline or bad
 * updates leave the packaged site available. No secrets, camera or user data
 * are transferred by this downloader.
 */
public final class SiteUpdate {
    private SiteUpdate() {}
    private static final String SITE = "https://resplendent-tanuki-7a98c9.netlify.app/";
    private static final String SCHEMA = "sabha-site-bundle-v1";
    private static final long MAX_TOTAL = 60_000_000L;
    private static final int MAX_FILE = 25_000_000;
    private static final String PREFS = "sabha-verified-site";
    private static final String KEY = "version";
    private static final String KEY_APK_CODE = "staged-for-apk-code";
    private static final String HEX = "[0-9a-f]{64}";
    private static int installedCode(Context context) throws android.content.pm.PackageManager.NameNotFoundException {
        return context.getPackageManager().getPackageInfo(context.getPackageName(),0).versionCode;
    }
    private static boolean cacheBelongsToApk(int cachedCode,int installedCode) {
        return cachedCode>0 && cachedCode==installedCode;
    }

    private static final class Asset {
        final String name, hash; final int size;
        Asset(String name, String hash, int size) {this.name=name;this.hash=hash;this.size=size;}
    }
    private static final class Manifest {
        final String version; final List<Asset> assets;
        Manifest(String version,List<Asset> assets) {this.version=version;this.assets=assets;}
    }
    private static File cache(Context context) {return new File(context.getFilesDir(),"sabha-site-cache");}
    private static String hash(byte[] bytes) throws IOException {
        try {
            byte[] result=MessageDigest.getInstance("SHA-256").digest(bytes);
            StringBuilder hex=new StringBuilder(64);
            for(byte b:result)hex.append(String.format(Locale.ROOT,"%02x",b&255));
            return hex.toString();
        }catch(Exception e){throw new IOException("SHA-256 unavailable",e);}
    }
    private static boolean safeName(String name) {
        if(name==null||name.isEmpty()||name.startsWith("/")||
           !name.matches("[A-Za-z0-9._/-]+")||name.equals("sabha-release.json"))return false;
        for(String part:name.split("/",-1))if(part.isEmpty()||part.equals(".")||part.equals(".."))return false;
        return true;
    }
    private static Manifest parse(byte[] bytes) throws IOException {
        try {
            JSONObject json=new JSONObject(new String(bytes,StandardCharsets.UTF_8));
            if(!SCHEMA.equals(json.optString("schema")))throw new IOException("Unknown website manifest");
            String version=json.optString("version");
            JSONArray input=json.getJSONArray("files");
            if(!version.matches(HEX)||input.length()<2||input.length()>100)throw new IOException("Invalid website manifest");
            List<Asset> assets=new ArrayList<>();Set<String> names=new HashSet<>();
            StringBuilder canonical=new StringBuilder("[");long total=0;
            for(int i=0;i<input.length();i++){
                JSONObject entry=input.getJSONObject(i);
                String name=entry.getString("path"),checksum=entry.getString("sha256");
                long amount=entry.getLong("size");
                if(!safeName(name)||!names.add(name)||!checksum.matches(HEX)||
                   amount<0||amount>MAX_FILE)throw new IOException("Unsafe website file");
                total+=amount;
                if(total>MAX_TOTAL)throw new IOException("Website exceeds safety limit");
                assets.add(new Asset(name,checksum,(int)amount));
                if(i>0)canonical.append(',');
                canonical.append("{\"path\":\"").append(name).append("\",\"size\":")
                    .append(amount).append(",\"sha256\":\"").append(checksum).append("\"}");
            }
            canonical.append(']');
            if(!names.contains("index.html")||!names.contains("recover.html")||
               !hash(canonical.toString().getBytes(StandardCharsets.UTF_8)).equals(version))
                throw new IOException("Incomplete or altered website manifest");
            return new Manifest(version,assets);
        }catch(JSONException e){throw new IOException("Unreadable website manifest",e);}
    }
    private static byte[] read(InputStream stream,int limit) throws IOException {
        try(InputStream input=stream;ByteArrayOutputStream out=new ByteArrayOutputStream()){
            byte[] block=new byte[8192];int count;
            while((count=input.read(block))!=-1){
                if(out.size()+count>limit)throw new IOException("Website file exceeds safety limit");
                out.write(block,0,count);
            }
            return out.toByteArray();
        }
    }
    private static byte[] download(String name,int limit) throws IOException {
        // No arbitrary URLs, following redirects or user-controlled hosts.
        HttpsURLConnection connection=(HttpsURLConnection)new URL(SITE+name).openConnection();
        connection.setInstanceFollowRedirects(false);
        connection.setConnectTimeout(8000);connection.setReadTimeout(8000);
        try {
            if(connection.getResponseCode()!=200)throw new IOException("Website file unavailable: "+name);
            return read(connection.getInputStream(),limit);
        }finally{connection.disconnect();}
    }
    private static void write(File file,byte[] bytes) throws IOException {
        File parent=file.getParentFile();
        if(parent==null||!parent.isDirectory()&&!parent.mkdirs())throw new IOException("Cannot create site cache");
        try(FileOutputStream out=new FileOutputStream(file)){out.write(bytes);out.getFD().sync();}
    }
    private static void verify(File dir,Manifest manifest) throws IOException {
        for(Asset asset:manifest.assets){
            File file=new File(dir,asset.name);
            if(!file.isFile()||file.length()!=asset.size||
               !hash(read(new FileInputStream(file),asset.size)).equals(asset.hash))
                throw new IOException("Cached website asset failed verification");
        }
    }
    /** v17 widgets require the website bridge. Never stage an older verified site that disables it. */
    private static boolean supportsWidgets(File dir,Manifest manifest) throws IOException {
        for(Asset asset:manifest.assets)if(asset.name.endsWith(".js") &&
            new String(read(new FileInputStream(new File(dir,asset.name)),asset.size),StandardCharsets.UTF_8)
                .contains("SabhaWidgets"))return true;
        return false;
    }
    /** v18 task alarms must not be disabled by the older live website cache. */
    private static boolean supportsReminders(File dir,Manifest manifest) throws IOException {
        for(Asset asset:manifest.assets)if(asset.name.endsWith(".js") &&
            new String(read(new FileInputStream(new File(dir,asset.name)),asset.size),StandardCharsets.UTF_8)
                .contains("SabhaReminders"))return true;
        return false;
    }
    /** v20 needs BOTH the signed punch bridge and the per-use private-sync vault.
     * Do not allow an older live website to replace these with an obsolete UI
     * on the next cold launch after installing a biometric APK. */
    private static boolean supportsBiometrics(File dir,Manifest manifest) throws IOException {
        boolean proof=false,vault=false;
        for(Asset asset:manifest.assets)if(asset.name.endsWith(".js")){
            String js=new String(read(new FileInputStream(new File(dir,asset.name)),asset.size),StandardCharsets.UTF_8);
            proof|=js.contains("SabhaBiometricProof");vault|=js.contains("SabhaBiometricVault");
        }
        return proof&&vault;
    }
    /** v1.22.1's device-local sync unlock must not be rolled back by the
     * older live website bundle (which still requires server attestation). */
    private static boolean supportsLocalSyncBiometrics(File dir,Manifest manifest) throws IOException {
        for(Asset asset:manifest.assets)if(asset.name.endsWith(".js")){
            String js=new String(read(new FileInputStream(new File(dir,asset.name)),asset.size),StandardCharsets.UTF_8);
            if(js.contains("data-sync-biometric-policy")&&js.contains("device-local-v1"))return true;
        }
        return false;
    }
    private static void delete(File file) {
        if(file.isDirectory()){
            File[] children=file.listFiles();if(children!=null)for(File child:children)delete(child);
        }
        // Only called for our app-private, generated cache paths.
        file.delete();
    }
    /** Verify before using a previously downloaded build. Safe on the UI thread for small bundles. */
    public static File currentCached(Context context) {
        try {
            SharedPreferences prefs=context.getSharedPreferences(PREFS,Context.MODE_PRIVATE);
            // A newly installed APK must serve its bundled site, not an older
            // cached website build. Keep generated cache bytes; do not touch
            // original-app storage or account data.
            if(!cacheBelongsToApk(prefs.getInt(KEY_APK_CODE,0),installedCode(context)))return null;
            String version=prefs.getString(KEY,"");
            if(version==null||!version.matches(HEX))return null;
            File dir=new File(cache(context),version);
            Manifest manifest=parse(read(new FileInputStream(new File(dir,"sabha-release.json")),1_000_000));
            if(!manifest.version.equals(version))return null;
            verify(dir,manifest);
            if(installedCode(context)>=17&&!supportsWidgets(dir,manifest))return null;
            if(installedCode(context)>=18&&!supportsReminders(dir,manifest))return null;
            if(installedCode(context)>=20&&!supportsBiometrics(dir,manifest))return null;
            if(installedCode(context)>=1022001&&!supportsLocalSyncBiometrics(dir,manifest))return null;
            return dir;
        }catch(Exception ignored){return null;}
    }
    /** Background thread only. Do NOT reload a live page in the middle of editing. */
    public static synchronized String checkForUpdate(Context context) {
        File staging=null; boolean downloaded=false;
        try {
            long started=System.currentTimeMillis();
            byte[] raw=download("sabha-release.json",1_000_000);
            Manifest manifest=parse(raw);
            File base=cache(context),dir=new File(base,manifest.version);
            // A previous process may have been killed during a download.
            File[] leftovers=base.listFiles();
            if(leftovers!=null)for(File old:leftovers)
                if(old.getName().startsWith("staging-"))delete(old);
            try{verify(dir,manifest);}
            catch(IOException missing){
                if(!base.isDirectory()&&!base.mkdirs())return "unavailable";
                staging=new File(base,"staging-"+UUID.randomUUID());
                if(!staging.mkdir())return "unavailable";
                for(Asset asset:manifest.assets){
                    if(System.currentTimeMillis()-started>30_000)throw new IOException("Website update timed out");
                    byte[] bytes=download(asset.name,asset.size);
                    if(bytes.length!=asset.size||!hash(bytes).equals(asset.hash))
                        throw new IOException("Website asset did not match manifest");
                    write(new File(staging,asset.name),bytes);
                }
                write(new File(staging,"sabha-release.json"),raw);
                verify(staging,manifest);
                if(dir.exists())delete(dir); // Only a corrupt generated version.
                if(!staging.renameTo(dir))throw new IOException("Cannot activate verified website cache");
                staging=null;downloaded=true;
            }
            if(installedCode(context)>=17&&!supportsWidgets(dir,manifest))return "unavailable";
            if(installedCode(context)>=18&&!supportsReminders(dir,manifest))return "unavailable";
            if(installedCode(context)>=20&&!supportsBiometrics(dir,manifest))return "unavailable";
            if(installedCode(context)>=1022001&&!supportsLocalSyncBiometrics(dir,manifest))return "unavailable";
            if(!context.getSharedPreferences(PREFS,Context.MODE_PRIVATE).edit()
                .putString(KEY,manifest.version)
                .putInt(KEY_APK_CODE,installedCode(context)).commit())return "unavailable";
            return downloaded?"ready":"current";
        }catch(Exception ignored){ return "unavailable"; /* Retain packaged/cached build. */ }
        finally{if(staging!=null)delete(staging);}
    }
}
