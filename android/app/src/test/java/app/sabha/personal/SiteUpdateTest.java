package app.sabha.personal;

import org.junit.Test;
import java.io.File;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import static org.junit.Assert.*;

/** Local JVM checks of the website bundle parser; NOT a device networking test. */
public class SiteUpdateTest {
    private static String hash(String content) throws Exception {
        byte[] bytes=MessageDigest.getInstance("SHA-256").digest(content.getBytes(StandardCharsets.UTF_8));
        StringBuilder out=new StringBuilder();
        for(byte b:bytes)out.append(String.format(java.util.Locale.ROOT,"%02x",b&255));
        return out.toString();
    }
    private static String fixture(String first) throws Exception {
        String canonical="[{\"path\":\""+first+"\",\"size\":1,\"sha256\":\""+
            "a".repeat(64)+"\"},{\"path\":\"recover.html\",\"size\":2,\"sha256\":\""+
            "b".repeat(64)+"\"}]";
        return "{\"schema\":\"sabha-site-bundle-v1\",\"version\":\""+hash(canonical)+
            "\",\"files\":"+canonical+"}";
    }
    private static Object parse(String raw) throws Exception {
        Method method=SiteUpdate.class.getDeclaredMethod("parse",byte[].class);
        method.setAccessible(true);
        try{return method.invoke(null,(Object)raw.getBytes(StandardCharsets.UTF_8));}
        catch(InvocationTargetException e){throw (Exception)e.getCause();}
    }
    @Test public void olderCachedWebsiteCannotMaskAnewApk() throws Exception {
        Method belongs=SiteUpdate.class.getDeclaredMethod("cacheBelongsToApk",int.class,int.class);
        belongs.setAccessible(true);
        assertFalse((Boolean)belongs.invoke(null,0,12)); // legacy cache: unknown origin
        assertFalse((Boolean)belongs.invoke(null,11,12)); // new package must show bundled site
        assertTrue((Boolean)belongs.invoke(null,12,12)); // staged by this installed package
    }
    @Test public void acceptsExactlyTheShippedWebBundle() throws Exception {
        File manifest=new File("src/main/assets/public/sabha-release.json");
        assertTrue("Run npm run android:sync first",manifest.isFile());
        assertNotNull(parse(new String(Files.readAllBytes(manifest.toPath()),StandardCharsets.UTF_8)));
    }
    @Test public void rejectsAlteredManifestAndUnsafePaths() throws Exception {
        assertNotNull(parse(fixture("index.html")));
        try{parse(fixture("index.html").replace("\"size\":1","\"size\":3"));fail("altered manifest accepted");}
        catch(java.io.IOException expected){/* version no longer matches */}
        try{parse(fixture("../index.html"));fail("unsafe path accepted");}
        catch(java.io.IOException expected){/* traversal forbidden */}
    }
    @Test public void oldCachedSiteCannotHideBiometricProofOrVault() throws Exception {
        String js="SabhaWidgets SabhaReminders SabhaBiometricProof SabhaBiometricVault";
        String files="[{\"path\":\"index.html\",\"size\":1,\"sha256\":\""+hash("x")+
            "\"},{\"path\":\"recover.html\",\"size\":2,\"sha256\":\""+hash("ok")+
            "\"},{\"path\":\"assets/app.js\",\"size\":"+js.length()+",\"sha256\":\""+hash(js)+"\"}]";
        Object manifest=parse("{\"schema\":\"sabha-site-bundle-v1\",\"version\":\""+hash(files)+
            "\",\"files\":"+files+"}");
        File dir=Files.createTempDirectory("sabha-biometric-cache-test").toFile();
        File assets=new File(dir,"assets");assertTrue(assets.mkdir());
        Method supports=SiteUpdate.class.getDeclaredMethod("supportsBiometrics",File.class,manifest.getClass());
        supports.setAccessible(true);
        try {
            File app=new File(assets,"app.js");
            Files.write(app.toPath(),"SabhaWidgets SabhaReminders".getBytes(StandardCharsets.UTF_8));
            assertFalse((Boolean)supports.invoke(null,dir,manifest));
            Files.write(app.toPath(),js.getBytes(StandardCharsets.UTF_8));
            assertTrue((Boolean)supports.invoke(null,dir,manifest));
            app.delete();
        } finally {assets.delete();dir.delete();}
    }
    @Test public void olderLiveWebsiteCannotMaskDeviceOnlyBiometricSyncUnlock() throws Exception {
        String oldJs="SabhaBiometricProof SabhaBiometricVault";
        String newJs=oldJs+" data-sync-biometric-policy device-local-v1";
        String files="[{\"path\":\"index.html\",\"size\":1,\"sha256\":\""+hash("x")+
            "\"},{\"path\":\"recover.html\",\"size\":2,\"sha256\":\""+hash("ok")+
            "\"},{\"path\":\"assets/app.js\",\"size\":"+newJs.length()+",\"sha256\":\""+hash(newJs)+"\"}]";
        Object manifest=parse("{\"schema\":\"sabha-site-bundle-v1\",\"version\":\""+hash(files)+
            "\",\"files\":"+files+"}");
        File dir=Files.createTempDirectory("sabha-local-biometric-cache-test").toFile();
        File assets=new File(dir,"assets");assertTrue(assets.mkdir());
        Method supports=SiteUpdate.class.getDeclaredMethod("supportsLocalSyncBiometrics",File.class,manifest.getClass());
        supports.setAccessible(true);
        try {
            File app=new File(assets,"app.js");
            Files.write(app.toPath(),oldJs.getBytes(StandardCharsets.UTF_8));
            assertFalse((Boolean)supports.invoke(null,dir,manifest));
            Files.write(app.toPath(),newJs.getBytes(StandardCharsets.UTF_8));
            assertTrue((Boolean)supports.invoke(null,dir,manifest));
            app.delete();
        } finally {assets.delete();dir.delete();}
    }
    @Test public void verifiesEveryCachedAssetAndRejectsCorruption() throws Exception {
        String files="[{\"path\":\"index.html\",\"size\":1,\"sha256\":\""+hash("x")+
            "\"},{\"path\":\"recover.html\",\"size\":2,\"sha256\":\""+hash("ok")+"\"}]";
        Object manifest=parse("{\"schema\":\"sabha-site-bundle-v1\",\"version\":\""+hash(files)+
            "\",\"files\":"+files+"}");
        File root=Files.createTempDirectory("sabha-android-bundle-test").toFile();
        Method verify=SiteUpdate.class.getDeclaredMethod("verify",File.class,manifest.getClass());
        verify.setAccessible(true);
        try {
            Files.write(new File(root,"index.html").toPath(),"x".getBytes(StandardCharsets.UTF_8));
            Files.write(new File(root,"recover.html").toPath(),"ok".getBytes(StandardCharsets.UTF_8));
            verify.invoke(null,root,manifest);
            Files.write(new File(root,"recover.html").toPath(),"no".getBytes(StandardCharsets.UTF_8));
            try{verify.invoke(null,root,manifest);fail("corrupt cached site accepted");}
            catch(InvocationTargetException expected){assertTrue(expected.getCause() instanceof java.io.IOException);}
        } finally {
            new File(root,"index.html").delete();new File(root,"recover.html").delete();root.delete();
        }
    }
}
