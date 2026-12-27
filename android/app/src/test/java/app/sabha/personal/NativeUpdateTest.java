package app.sabha.personal;

import org.junit.Test;
import java.io.IOException;
import java.lang.reflect.Field;
import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.Signature;
import java.util.Base64;
import static org.junit.Assert.*;

/** Pure JVM tests of the Android signed-feed parser; not an on-phone install test. */
public class NativeUpdateTest {
    private static final NativeUpdate.Codec BASE64=new NativeUpdate.Codec(){
        public byte[] decode(String s){return Base64.getDecoder().decode(s);}
        public String encode(byte[] b){return Base64.getEncoder().encodeToString(b);}
    };
    private static KeyPair keys() throws Exception {
        KeyPairGenerator generator=KeyPairGenerator.getInstance("RSA");
        generator.initialize(2048);return generator.generateKeyPair();
    }
    private static String signed(KeyPair keys,int code,String platform,String path) throws Exception {
        String name="1.3-test", hash="a".repeat(64);
        String canonical="sabha-native-release-v1\n"+platform+"\n"+code+"\n"+name+"\n"+path+"\n5\n"+hash+"\n";
        Signature signer=Signature.getInstance("SHA256withRSA");
        signer.initSign(keys.getPrivate());signer.update(canonical.getBytes(StandardCharsets.UTF_8));
        return "{\"schema\":\"sabha-native-release-v1\",\"platform\":\""+platform+
            "\",\"versionCode\":"+code+",\"versionName\":\""+name+
            "\",\"path\":\""+path+"\",\"size\":5,\"sha256\":\""+hash+
            "\",\"signature\":\""+Base64.getEncoder().encodeToString(signer.sign())+"\"}";
    }
    private static Object parse(String feed,KeyPair keys,int current) throws Exception {
        return NativeUpdate.parse(feed.getBytes(StandardCharsets.UTF_8),keys.getPublic(),current,BASE64);
    }
    @Test public void acceptsNewerOfflineSignedFeedAndRejectsRollback() throws Exception {
        KeyPair key=keys();String manifest=signed(key,4,"android","native/android/sabha-4.apk");
        Object result=parse(manifest,key,3);assertNotNull(result);
        Field version=result.getClass().getDeclaredField("code");version.setAccessible(true);
        assertEquals(4,version.getInt(result));
        assertNull(parse(manifest,key,4));assertNull(parse(manifest,key,5));
    }
    @Test public void rejectsTamperedFeedAndWrongKey() throws Exception {
        KeyPair key=keys();String feed=signed(key,4,"android","native/android/sabha-4.apk");
        assertThrows(Exception.class,()->parse(feed.replace("sabha-4.apk","other.apk"),key,3));
        assertThrows(Exception.class,()->parse(feed,keys(),3));
        assertThrows(Exception.class,()->parse(feed.replace("\"size\":5","\"size\":6"),key,3));
    }
    @Test public void rejectsTraversalWrongPlatformAndExtraneousFields() throws Exception {
        KeyPair key=keys();
        assertThrows(IOException.class,()->parse(signed(key,4,"windows","native/windows/app.exe"),key,3));
        assertThrows(IOException.class,()->parse(signed(key,4,"android","native/android/../evil.apk"),key,3));
        String good=signed(key,4,"android","native/android/sabha-4.apk");
        assertThrows(IOException.class,()->parse(good.replace("\"schema\"","\"extra\":true,\"schema\""),key,3));
    }
}
