package app.sabha.personal;
import org.junit.Test;
import static org.junit.Assert.*;
/** Protocol-only tests. Attestation and prompt require separate trusted-server/device tests. */
public class BiometricProofTest {
    private static final String A="ce5caf1e-e541-41dd-817f-3b713a932114";
    private static final String N="a".repeat(64);
    @Test public void domainAndAccountAreBoundIntoDifferentProofs(){
        assertEquals("sabha-biometric-enroll-v1\n"+A+"\n"+N,BiometricProof.enrollmentPayload(A,N));
        assertEquals("sabha-biometric-v1\n"+A+"\nmorning\n"+N,BiometricProof.punchPayload(A,"morning",N));
        assertNotEquals(BiometricProof.punchPayload(A,"morning",N),BiometricProof.punchPayload(A,"night",N));
        assertEquals("sabha-biometric-v1\n"+A+"\nunlock\n"+N,BiometricProof.punchPayload(A,"unlock",N));
    }
    @Test public void rejectsMalformedOrClientSelectedProofs() throws Exception {
        try{BiometricProof.punchPayload(A,"login",N);fail();}catch(IllegalArgumentException expected){}
        try{BiometricProof.enrollmentPayload(A,"my-nonce");fail();}catch(IllegalArgumentException expected){}
        try{BiometricProof.punchPayload("other", "morning",N);fail();}catch(IllegalArgumentException expected){}
        assertNotEquals(BiometricProof.alias(A),BiometricProof.alias("ed5caf1e-e541-41dd-817f-3b713a932114"));
    }
}
