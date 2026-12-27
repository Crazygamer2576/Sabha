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
import android.util.Base64;
import androidx.core.content.FileProvider;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.MessageDigest;
import java.security.PublicKey;
import java.security.spec.X509EncodedKeySpec;
import java.security.SignatureException;
import java.util.Locale;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;

/** OPTIONAL native APK upgrades. Website UI updates use SiteUpdate instead.
 * A native release needs an OFFLINE signed feed, a pinned HTTPS download,
 * matching APK SHA-256, package, version and installed signing certificate.
 * Android always requires the owner's consent and may require permission for
 * installing unknown apps. Nothing silently installs or deletes user data.
 */
public final class NativeUpdate {
    private NativeUpdate() {}
    private static final String SITE="https://sabhastore.netlify.app/";
    private static final String SCHEMA="sabha-native-release-v1";
    private static final int MAX_APK=100_000_000;
    private static final String HEX="[a-f0-9]{64}";
    private static final class Feed {
        final int code,size;final String name,path,hash;
        Feed(int code,String name,String path,int size,String hash) {
            this.code=code;this.name=name;this.path=path;this.size=size;this.hash=hash;
        }
    }
    private static String hash(File file) throws Exception {
        MessageDigest md=MessageDigest.getInstance("SHA-256");
        try(InputStream input=new FileInputStream(file)) {
            byte[] block=new byte[8192];int n;
            while((n=input.read(block))!=-1)md.update(block,0,n);
        }
        StringBuilder result=new StringBuilder(64);
        for(byte b:md.digest())result.append(String.format(Locale.ROOT,"%02x",b&255));
        return result.toString();
    }
    private static byte[] read(InputStream stream,int limit) throws IOException {
        try(InputStream input=stream;ByteArrayOutputStream out=new ByteArrayOutputStream()){
            byte[] block=new byte[4096];int n;
            while((n=input.read(block))!=-1){
                if(out.size()+n>limit)throw new IOException("Native release feed too large");
                out.write(block,0,n);
            }
            return out.toByteArray();
        }
    }
    private static HttpsURLConnection open(String path) throws IOException {
        HttpsURLConnection c=(HttpsURLConnection)new URL(SITE+path).openConnection();
        c.setInstanceFollowRedirects(false);
        c.setConnectTimeout(8000);c.setReadTimeout(8000);
        if(c.getResponseCode()!=200){c.disconnect();throw new IOException("Native update unavailable");}
        return c;
    }
    private static PublicKey publicKey(InputStream input) throws Exception {
        String pem=new String(read(input,4096),StandardCharsets.US_ASCII)
            .replace("-----BEGIN PUBLIC KEY-----","")
            .replace("-----END PUBLIC KEY-----","").replaceAll("\\s","");
        return KeyFactory.getInstance("RSA").generatePublic(
            new X509EncodedKeySpec(Base64.decode(pem,Base64.DEFAULT)));
    }
    /** Inject only the Base64 codec in JVM tests; Android API 23 lacks java.util.Base64. */
    interface Codec { byte[] decode(String value); String encode(byte[] value); }
    static Feed parse(byte[] bytes,PublicKey key,int currentCode) throws Exception {
        return parse(bytes,key,currentCode,new Codec(){
            public byte[] decode(String value){return Base64.decode(value,Base64.NO_WRAP);}
            public String encode(byte[] value){return Base64.encodeToString(value,Base64.NO_WRAP);}
        });
    }
    /** Package-private pure parser: Node's offline signer uses this exact canonical format. */
    static Feed parse(byte[] bytes,PublicKey key,int currentCode,Codec codec) throws Exception {
        if(bytes.length>4096)throw new IOException("Native release feed too large");
        JSONObject o=new JSONObject(new String(bytes,StandardCharsets.UTF_8));
        if(o.length()!=8||!SCHEMA.equals(o.optString("schema"))||
           !"android".equals(o.optString("platform"))||
           !(o.get("versionCode") instanceof Number)||!(o.get("size") instanceof Number))
            throw new IOException("Invalid native release feed");
        long version=o.getLong("versionCode"),size=o.getLong("size");
        String name=o.getString("versionName"),path=o.getString("path"),
            digest=o.getString("sha256"),sig=o.getString("signature");
        if(version<1||version>1_000_000_000L||size<1||size>MAX_APK||
           !name.matches("[0-9]+(\\.[0-9]+){1,3}(-[A-Za-z0-9._-]+)?")||
           !path.matches("native/android/[A-Za-z0-9][A-Za-z0-9._-]*\\.apk")||
           !digest.matches(HEX)||!sig.matches("[A-Za-z0-9+/]+={0,2}")||sig.length()>1024)
            throw new IOException("Invalid native release metadata");
        String canonical=SCHEMA+"\nandroid\n"+version+"\n"+name+"\n"+path+"\n"+size+"\n"+digest+"\n";
        byte[] decoded=codec.decode(sig);
        if(!codec.encode(decoded).equals(sig))
            throw new IOException("Invalid native update signature encoding");
        java.security.Signature verifier=java.security.Signature.getInstance("SHA256withRSA");
        verifier.initVerify(key);
        verifier.update(canonical.getBytes(StandardCharsets.UTF_8));
        if(!verifier.verify(decoded))throw new SignatureException("Native update feed signature invalid");
        if(version<=currentCode)return null; // Never downgrade or reinstall.
        return new Feed((int)version,name,path,(int)size,digest);
    }
    @SuppressWarnings("deprecation")
    private static PackageInfo packageInfo(PackageManager pm,String path,int flags) throws Exception {
        PackageInfo result=path==null?pm.getPackageInfo("app.sabha.personal",flags):pm.getPackageArchiveInfo(path,flags);
        if(result==null)throw new IOException("APK package could not be inspected");
        return result;
    }
    @SuppressWarnings("deprecation")
    private static Signature[] signers(PackageInfo info) {
        if(Build.VERSION.SDK_INT>=28)return info.signingInfo==null?null:info.signingInfo.getApkContentsSigners();
        return info.signatures;
    }
    private static int currentCode(Activity activity) throws Exception {
        PackageManager pm=activity.getPackageManager();
        return packageInfo(pm,null,0).versionCode;
    }
    private static void verifyApk(Activity activity,File file,Feed feed) throws Exception {
        if(!file.isFile()||file.length()!=feed.size||!hash(file).equals(feed.hash))
            throw new IOException("Native APK bytes do not match signed feed");
        PackageManager pm=activity.getPackageManager();
        int flags=Build.VERSION.SDK_INT>=28?PackageManager.GET_SIGNING_CERTIFICATES:PackageManager.GET_SIGNATURES;
        PackageInfo candidate=packageInfo(pm,file.getAbsolutePath(),flags);
        PackageInfo installed=packageInfo(pm,null,flags);
        if(!activity.getPackageName().equals(candidate.packageName)||candidate.versionCode!=feed.code||
            !feed.name.equals(candidate.versionName)||candidate.versionCode<=installed.versionCode)
            throw new IOException("Native APK is not a newer version of Sabha");
        Signature[] a=signers(candidate),b=signers(installed);
        if(a==null||b==null||a.length!=1||b.length!=1||
           !MessageDigest.isEqual(a[0].toByteArray(),b[0].toByteArray()))
            throw new IOException("Native APK signing certificate differs from installed Sabha");
    }
    private static File stage(Activity activity,Feed feed) throws Exception {
        File dir=new File(activity.getFilesDir(),"native-updates");
        if(!dir.isDirectory()&&!dir.mkdirs())throw new IOException("Cannot create private update directory");
        File apk=new File(dir,"sabha-v"+feed.code+".apk");
        try{verifyApk(activity,apk,feed);return apk;}
        catch(Exception invalid){if(apk.exists()&&!apk.delete())throw new IOException("Cannot discard invalid cached update");}
        File partial=new File(dir,"sabha-v"+feed.code+".partial");
        if(partial.exists()&&!partial.delete())throw new IOException("Cannot discard partial update");
        try {
            HttpsURLConnection c=open(feed.path);
            try(InputStream input=c.getInputStream();FileOutputStream out=new FileOutputStream(partial)){
                byte[] block=new byte[8192];int n,total=0;
                MessageDigest md=MessageDigest.getInstance("SHA-256");
                while((n=input.read(block))!=-1){
                    total+=n;if(total>feed.size)throw new IOException("APK exceeds signed size");
                    out.write(block,0,n);md.update(block,0,n);
                }
                out.getFD().sync();
                if(total!=feed.size)throw new IOException("APK size differs from signed feed");
                StringBuilder digest=new StringBuilder(64);
                for(byte b:md.digest())digest.append(String.format(Locale.ROOT,"%02x",b&255));
                if(!feed.hash.equals(digest.toString()))throw new IOException("APK hash differs from signed feed");
            }finally{c.disconnect();}
            if(!partial.renameTo(apk))throw new IOException("Cannot stage complete APK");
            try{verifyApk(activity,apk,feed);return apk;}
            catch(Exception invalid){apk.delete();throw invalid;}
        }catch(Exception failure){partial.delete();throw failure;}
    }
    private static void onUi(Activity activity,Runnable task) {
        activity.runOnUiThread(()->{if(!activity.isFinishing()&&!activity.isDestroyed())task.run();});
    }
    private static void install(Activity activity,File apk){
        if(Build.VERSION.SDK_INT>=26&&!activity.getPackageManager().canRequestPackageInstalls()){
            new AlertDialog.Builder(activity).setTitle("Android approval required")
                .setMessage("Allow installs from Sabha in Android settings, then reopen Sabha to retry. No app data was deleted.")
                .setNegativeButton("Later",null).setPositiveButton("Open settings",(d,w)->{
                    Intent settings=new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:"+activity.getPackageName()));
                    activity.startActivity(settings);
                }).show();
            return;
        }
        Uri uri=FileProvider.getUriForFile(activity,activity.getPackageName()+".fileprovider",apk);
        Intent intent=new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(uri,"application/vnd.android.package-archive");
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        activity.startActivity(intent); // Android's installer asks for final consent.
    }
    /** Background thread only. A missing feed is normal until native releases exist. */
    public static String checkAndPrompt(Activity activity){
        try {
            byte[] raw;
            HttpsURLConnection c=open("native-android.json");
            try{raw=read(c.getInputStream(),4096);}finally{c.disconnect();}
            PublicKey key=publicKey(activity.getResources().openRawResource(R.raw.sabha_update_public));
            Feed feed=parse(raw,key,currentCode(activity));
            if(feed==null)return "current";
            onUi(activity,()->new AlertDialog.Builder(activity).setTitle("Sabha app update")
                .setMessage("Native update "+feed.name+" is available. Website updates do not need an APK. Download this signed APK privately? Android will ask again before installation.")
                .setNegativeButton("Later",null).setPositiveButton("Download verified APK",(d,w)->
                    new Thread(()->{
                        try {
                            File apk=stage(activity,feed);
                            onUi(activity,()->new AlertDialog.Builder(activity)
                                .setTitle("Verified Sabha APK ready")
                                .setMessage("This APK matches Sabha's installed signing certificate. Install it now? Android may ask you to allow installs from Sabha first; do not uninstall the old app.")
                                .setNegativeButton("Later",null)
                                .setPositiveButton("Continue to Android installer",(d2,w2)->install(activity,apk)).show());
                        }catch(Exception failure){onUi(activity,()->new AlertDialog.Builder(activity)
                            .setTitle("Update not installed")
                            .setMessage("The native APK could not be downloaded or verified. Your installed Sabha app and data were not changed.")
                            .setPositiveButton("OK",null).show());}
                    },"Sabha-native-APK-download").start()).show());
            return "offered"; // Not downloaded or installed until the owner agrees.
        }catch(Exception ignored){return "unavailable"; /* Offline or no valid signed feed. */}
    }
}
