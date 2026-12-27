package app.sabha.personal;

import org.junit.Test;
import javax.crypto.Cipher;
import javax.crypto.spec.SecretKeySpec;
import javax.crypto.spec.GCMParameterSpec;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import static org.junit.Assert.*;

/** Tests the stored-blob format; the actual Android Keystore/BiometricPrompt
 * still require a physical-device test. No user passphrase or device data. */
public class BiometricVaultTest {
    @Test public void acceptsPreviouslySavedTwelveCharacterPassphrase() throws Exception {
        byte[] pass="exactly12abc".getBytes(StandardCharsets.UTF_8);
        assertEquals(12,pass.length);
        byte[] iv=new byte[12];new SecureRandom().nextBytes(iv);
        byte[] key=new byte[16];new SecureRandom().nextBytes(key);
        Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE,new SecretKeySpec(key,"AES"),new GCMParameterSpec(128,iv));
        byte[] saved=cipher.doFinal(pass);
        assertEquals(28,saved.length); // 12 bytes plaintext + 16 byte authentication tag
        assertTrue(BiometricVault.validStoredCiphertext(iv,saved));
        cipher.init(Cipher.DECRYPT_MODE,new SecretKeySpec(key,"AES"),new GCMParameterSpec(128,iv));
        assertArrayEquals(pass,cipher.doFinal(saved));
    }
    @Test public void rejectsTruncatedCiphertextAndWrongNonceSize() {
        assertFalse(BiometricVault.validStoredCiphertext(new byte[12],new byte[27]));
        assertFalse(BiometricVault.validStoredCiphertext(new byte[11],new byte[28]));
        assertFalse(BiometricVault.validStoredCiphertext(new byte[12],new byte[8193]));
        assertFalse(BiometricVault.validStoredCiphertext(null,new byte[28]));
    }
}
