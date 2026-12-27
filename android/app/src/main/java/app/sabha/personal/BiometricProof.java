package app.sabha.personal;

import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.os.Build;
import android.os.CancellationSignal;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONArray;
import java.nio.charset.StandardCharsets;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.PrivateKey;
import java.security.Signature;
import java.security.cert.Certificate;
import java.security.spec.ECGenParameterSpec;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Hardware proof source, NOT a punch writer. No score is awarded from client-only
 * results. Server must validate attestation chain, policy and one-use challenge
 * before it can create a biometric receipt.
 */
@CapacitorPlugin(name="SabhaBiometricProof")
public final class BiometricProof extends Plugin {
    private final AtomicBoolean prompting=new AtomicBoolean(false);
    static final String ACCOUNT="[a-fA-F0-9-]{36}";
    static final String NONCE="[a-f0-9]{64}";
    static final String DOMAIN="sabha-biometric-v1";
    static final String ENROLL_DOMAIN="sabha-biometric-enroll-v1";

    static String enrollmentPayload(String account,String nonce){
        if(account==null||!account.matches(ACCOUNT)||nonce==null||!nonce.matches(NONCE))
            throw new IllegalArgumentException("Invalid enrollment challenge.");
        return ENROLL_DOMAIN+"\n"+account.toLowerCase(java.util.Locale.ROOT)+"\n"+nonce;
    }
    static String punchPayload(String account,String kind,String nonce){
        if(account==null||!account.matches(ACCOUNT)||nonce==null||!nonce.matches(NONCE)||
            !("morning".equals(kind)||"night".equals(kind)||"unlock".equals(kind)))
            throw new IllegalArgumentException("Invalid punch challenge.");
        return DOMAIN+"\n"+account.toLowerCase(java.util.Locale.ROOT)+"\n"+kind+"\n"+nonce;
    }
    static String alias(String account) throws Exception {
        if(account==null||!account.matches(ACCOUNT))throw new IllegalArgumentException("Invalid account.");
        byte[] sha=MessageDigest.getInstance("SHA-256").digest(account.toLowerCase(java.util.Locale.ROOT).getBytes(StandardCharsets.UTF_8));
        StringBuilder out=new StringBuilder("sabha-biometric-v1-");
        for(byte b:sha)out.append(String.format(java.util.Locale.ROOT,"%02x",b&255));
        return out.toString();
    }
    static KeyStore store() throws Exception {KeyStore ks=KeyStore.getInstance("AndroidKeyStore");ks.load(null);return ks;}
    static void requireStrong(Plugin plugin){
        if(Build.VERSION.SDK_INT<30)throw new IllegalStateException("Biometric-only proof requires Android 11 or newer; use QR instead.");
        BiometricManager manager=(BiometricManager)plugin.getContext().getSystemService(android.content.Context.BIOMETRIC_SERVICE);
        if(manager==null||manager.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG)!=BiometricManager.BIOMETRIC_SUCCESS)
            throw new IllegalStateException("No enrolled Android strong biometric is available. QR is still available.");
    }
    @PluginMethod public void capability(PluginCall call){
        JSObject status=new JSObject();
        try{
            requireStrong(this);
            status.put("strong",true);
            String account=call.getString("account");
            status.put("enrolledKey",account!=null&&store().containsAlias(alias(account)));
        }catch(Exception e){status.put("strong",false);status.put("enrolledKey",false);}
        call.resolve(status);
    }
    @PluginMethod public void enroll(PluginCall call){
        try{
            requireStrong(this);
            String account=call.getString("account"),nonce=call.getString("nonce");
            byte[] challenge=enrollmentPayload(account,nonce).getBytes(StandardCharsets.UTF_8);
            String keyAlias=alias(account);
            KeyStore ks=store();
            if(ks.containsAlias(keyAlias))throw new IllegalStateException("A biometric key already exists for this account. Do not replace it without a recovery flow.");
            KeyPairGenerator generator=KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC,"AndroidKeyStore");
            generator.initialize(new KeyGenParameterSpec.Builder(keyAlias,KeyProperties.PURPOSE_SIGN)
                .setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1"))
                .setDigests(KeyProperties.DIGEST_SHA256)
                .setUserAuthenticationRequired(true)
                .setUserAuthenticationParameters(0,KeyProperties.AUTH_BIOMETRIC_STRONG)
                .setInvalidatedByBiometricEnrollment(true)
                .setAttestationChallenge(challenge)
                .build());
            try{generator.generateKeyPair();}
            catch(Exception keyError){throw new IllegalStateException("Android Keystore key generation ("+
                keyError.getClass().getSimpleName()+"): "+keyError.getMessage(),keyError);}
            Certificate[] chain;
            try{chain=store().getCertificateChain(keyAlias);}
            catch(Exception chainError){throw new IllegalStateException("Android certificate-chain export ("+
                chainError.getClass().getSimpleName()+"): "+chainError.getMessage(),chainError);}
            if(chain==null||chain.length<2||chain.length>10){store().deleteEntry(keyAlias);throw new IllegalStateException("Hardware attestation unavailable; QR remains available.");}
            JSONArray der=new JSONArray();
            for(Certificate certificate:chain)der.put(Base64.encodeToString(certificate.getEncoded(),Base64.NO_WRAP));
            JSObject result=new JSObject();result.put("chain",der);call.resolve(result);
        }catch(Exception error){call.reject(error.getMessage()==null?"Biometric key could not be enrolled.":error.getMessage());}
    }
    /** The caller must revoke the old SERVER key first. Losing a phone never grants a punch. */
    @PluginMethod public void forgetLocalKey(PluginCall call){
        try{
            String account=call.getString("account");
            String keyAlias=alias(account);
            KeyStore ks=store();
            if(ks.containsAlias(keyAlias))ks.deleteEntry(keyAlias);
            call.resolve(new JSObject());
        }catch(Exception error){call.reject("Could not remove local biometric key.");}
    }
    @PluginMethod public void sign(PluginCall call){
        if(!prompting.compareAndSet(false,true)){call.reject("Another biometric prompt is already open.");return;}
        try{
            requireStrong(this);
            String account=call.getString("account"),kind=call.getString("kind"),nonce=call.getString("nonce");
            final byte[] payload=punchPayload(account,kind,nonce).getBytes(StandardCharsets.UTF_8);
            KeyStore.Entry entry=store().getEntry(alias(account),null);
            if(!(entry instanceof KeyStore.PrivateKeyEntry))throw new IllegalStateException("Enroll a verified biometric key first, or use QR.");
            Signature signature=Signature.getInstance("SHA256withECDSA");
            signature.initSign(((KeyStore.PrivateKeyEntry)entry).getPrivateKey());
            getActivity().runOnUiThread(()->{
                try{
                    BiometricPrompt prompt=new BiometricPrompt.Builder(getActivity())
                        .setTitle("unlock".equals(kind)?"Confirm Sabha private unlock":("night".equals(kind)?"Sabha night check-out":"Sabha morning punch-in"))
                        .setSubtitle("Strong biometric only; no PIN or local popup grants a server proof")
                        .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
                        .setNegativeButton("Use QR instead",getActivity().getMainExecutor(),(dialog,which)->{
                            if(prompting.getAndSet(false))call.reject("Biometric cancelled. No punch recorded.");
                        }).build();
                    prompt.authenticate(new BiometricPrompt.CryptoObject(signature),new CancellationSignal(),
                      getActivity().getMainExecutor(),new BiometricPrompt.AuthenticationCallback(){
                        @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result){
                            try{
                                Signature authorized=result.getCryptoObject()==null?null:result.getCryptoObject().getSignature();
                                if(authorized==null)throw new IllegalStateException("Biometric operation was not authorized.");
                                authorized.update(payload);
                                JSObject response=new JSObject();
                                response.put("signature",Base64.encodeToString(authorized.sign(),Base64.NO_WRAP));
                                if(prompting.getAndSet(false))call.resolve(response);
                            }catch(Exception error){if(prompting.getAndSet(false))call.reject("Biometric signature failed; no punch recorded.");}
                        }
                        @Override public void onAuthenticationError(int errorCode,CharSequence message){
                            if(prompting.getAndSet(false))call.reject("Biometric prompt ended without a punch: "+message);
                        }
                    });
                }catch(Exception error){if(prompting.getAndSet(false))call.reject("Biometric prompt unavailable; use QR.");}
            });
        }catch(Exception error){prompting.set(false);call.reject(error.getMessage()==null?"Biometric signing unavailable; use QR.":error.getMessage());}
    }
}
