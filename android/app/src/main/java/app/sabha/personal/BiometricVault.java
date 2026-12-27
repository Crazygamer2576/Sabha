package app.sabha.personal;

import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.os.CancellationSignal;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.util.concurrent.atomic.AtomicBoolean;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Opt-in local copy of the private-sync passphrase. A strong biometric must
 * authorize EACH AES-GCM operation; the key is device-bound and never backed up.
 * This device-only unlock never writes a ritual receipt or earns biometric
 * points. The web caller checks the signed-in account; the manual passphrase
 * remains the recovery path when a key is unavailable or invalidated. */
@CapacitorPlugin(name="SabhaBiometricVault")
public final class BiometricVault extends Plugin {
    private final AtomicBoolean prompting=new AtomicBoolean(false);
    static String alias(String account) throws Exception {
        if(account==null||!account.matches("[a-f0-9-]{36}"))throw new IllegalArgumentException("Invalid account.");
        byte[] hash=MessageDigest.getInstance("SHA-256").digest(account.getBytes(StandardCharsets.UTF_8));
        StringBuilder sb=new StringBuilder("sabha-sync-biometric-v1-");
        for(byte b:hash)sb.append(String.format(java.util.Locale.ROOT,"%02x",b&255));
        return sb.toString();
    }
    private android.content.SharedPreferences prefs(){return getContext().getSharedPreferences("sabha-biometric-sync-v1",0);}
    private static KeyStore keystore() throws Exception {KeyStore k=KeyStore.getInstance("AndroidKeyStore");k.load(null);return k;}
    // AES-GCM appends a 16-byte authentication tag. A valid minimum-length
    // 12-byte UTF-8 passphrase therefore produces 28 bytes, not 29. This
    // check must accept ciphertexts saved by the previous installed build.
    static boolean validStoredCiphertext(byte[] iv,byte[] encrypted){
        return iv!=null&&iv.length==12&&encrypted!=null&&encrypted.length>=28&&encrypted.length<=8192;
    }
    private BiometricPrompt prompt(String title,android.content.DialogInterface.OnClickListener cancel){
        return new BiometricPrompt.Builder(getActivity()).setTitle(title)
            .setSubtitle("Strong biometric only; the private sync passphrase remains on this phone")
            .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
            .setNegativeButton("Use passphrase instead",getActivity().getMainExecutor(),cancel).build();
    }
    @PluginMethod public void availability(PluginCall call){
        JSObject result=new JSObject();
        try {String a=alias(call.getString("account"));
            result.put("saved",prefs().contains(a)&&keystore().containsAlias(a));
        } catch(Exception e){result.put("saved",false);}call.resolve(result);
    }
    @PluginMethod public void forget(PluginCall call){
        try{String a=alias(call.getString("account"));prefs().edit().remove(a).apply();
            if(keystore().containsAlias(a))keystore().deleteEntry(a);call.resolve();
        }catch(Exception e){call.reject("Could not remove this phone’s saved sync unlock.");}
    }
    @PluginMethod public void save(PluginCall call){
        if(!prompting.compareAndSet(false,true)){call.reject("Another biometric prompt is open.");return;}
        try{
            BiometricProof.requireStrong(this);
            String a=alias(call.getString("account")),pass=call.getString("passphrase");
            if(pass==null||pass.length()<12||pass.length()>4096)throw new IllegalArgumentException("Invalid private sync passphrase.");
            byte[] plaintext=pass.getBytes(StandardCharsets.UTF_8);
            KeyStore ks=keystore();
            if(!ks.containsAlias(a)){
                KeyGenerator gen=KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore");
                gen.init(new KeyGenParameterSpec.Builder(a,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setUserAuthenticationRequired(true)
                    .setUserAuthenticationParameters(0,KeyProperties.AUTH_BIOMETRIC_STRONG)
                    .setInvalidatedByBiometricEnrollment(true)
                    .build());gen.generateKey();
            }
            SecretKey key=(SecretKey)ks.getKey(a,null);
            Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");cipher.init(Cipher.ENCRYPT_MODE,key);
            getActivity().runOnUiThread(()->{
                try{prompt("Save private sync on this phone",(dialog,which)->{
                    java.util.Arrays.fill(plaintext,(byte)0);
                    if(prompting.getAndSet(false))call.reject("Not saved; use your passphrase.");
                }).authenticate(new BiometricPrompt.CryptoObject(cipher),new CancellationSignal(),getActivity().getMainExecutor(),new BiometricPrompt.AuthenticationCallback(){
                    @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result){
                        try{Cipher c=result.getCryptoObject()==null?null:result.getCryptoObject().getCipher();
                            if(c==null)throw new IllegalStateException("No authenticated cipher.");
                            byte[] encrypted=c.doFinal(plaintext);
                            byte[] iv=c.getIV();if(iv==null||iv.length!=12)throw new IllegalStateException("Invalid nonce.");
                            String stored=Base64.encodeToString(iv,Base64.NO_WRAP)+":"+Base64.encodeToString(encrypted,Base64.NO_WRAP);
                            if(!prefs().edit().putString(a,stored).commit())throw new IllegalStateException("Secure save failed.");
                            if(prompting.getAndSet(false))call.resolve();
                        }catch(Exception e){if(prompting.getAndSet(false))call.reject("Could not save biometric unlock.");}
                        finally {java.util.Arrays.fill(plaintext,(byte)0);}
                    }
                    @Override public void onAuthenticationError(int code,CharSequence text){
                        java.util.Arrays.fill(plaintext,(byte)0);
                        if(prompting.getAndSet(false))call.reject("Biometric cancelled; passphrase not saved.");
                    }
                });}catch(Exception e){java.util.Arrays.fill(plaintext,(byte)0);if(prompting.getAndSet(false))call.reject("Biometric prompt unavailable.");}
            });
        }catch(Exception e){prompting.set(false);call.reject(e.getMessage()==null?"Could not save passphrase.":e.getMessage());}
    }
    @PluginMethod public void unlock(PluginCall call){
        if(!prompting.compareAndSet(false,true)){call.reject("Another biometric prompt is open.");return;}
        try{
            BiometricProof.requireStrong(this);
            String a=alias(call.getString("account")),stored=prefs().getString(a,null);
            if(stored==null||!stored.matches("^[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$"))throw new IllegalStateException("No saved biometric unlock; use your passphrase.");
            String[] parts=stored.split(":",-1);byte[] iv=Base64.decode(parts[0],Base64.DEFAULT),encrypted=Base64.decode(parts[1],Base64.DEFAULT);
            if(!validStoredCiphertext(iv,encrypted))throw new IllegalStateException("Invalid stored unlock; use your passphrase.");
            SecretKey key=(SecretKey)keystore().getKey(a,null);
            if(key==null)throw new IllegalStateException("Biometric key was invalidated; use your passphrase.");
            Cipher c=Cipher.getInstance("AES/GCM/NoPadding");c.init(Cipher.DECRYPT_MODE,key,new GCMParameterSpec(128,iv));
            getActivity().runOnUiThread(()->{
                try{prompt("Unlock Sabha private sync",(dialog,which)->{
                    if(prompting.getAndSet(false))call.reject("Unlock cancelled; use your passphrase.");
                }).authenticate(new BiometricPrompt.CryptoObject(c),new CancellationSignal(),getActivity().getMainExecutor(),new BiometricPrompt.AuthenticationCallback(){
                    @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result){
                        try{Cipher authorized=result.getCryptoObject()==null?null:result.getCryptoObject().getCipher();
                            if(authorized==null)throw new IllegalStateException("No authenticated cipher.");
                            byte[] decoded=authorized.doFinal(encrypted);
                            String pass=new String(decoded,StandardCharsets.UTF_8);java.util.Arrays.fill(decoded,(byte)0);
                            JSObject obj=new JSObject();obj.put("passphrase",pass);
                            if(prompting.getAndSet(false))call.resolve(obj);
                        }catch(Exception e){if(prompting.getAndSet(false))call.reject("Private sync biometric unlock failed; use your passphrase.");}
                    }
                    @Override public void onAuthenticationError(int code,CharSequence text){
                        if(prompting.getAndSet(false))call.reject("Unlock cancelled; use your passphrase.");
                    }
                });}catch(Exception e){if(prompting.getAndSet(false))call.reject("Biometric prompt unavailable; use passphrase.");}
            });
        }catch(Exception e){prompting.set(false);call.reject(e.getMessage()==null?"Use your passphrase.":e.getMessage());}
    }
}
