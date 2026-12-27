package app.sabha.personal;
import org.junit.Test;
import static org.junit.Assert.*;

/** Pure identifier behavior only; live alarm, ringtone and lock screen require device tests. */
public class ReminderEngineTest {
    @Test public void taskKeysRemainAccountScopedAndStable(){
        String first=ReminderEngine.key("account-one","task-1");
        String other=ReminderEngine.key("account-two","task-1");
        assertNotEquals(first,other);
        assertEquals(first,ReminderEngine.key("account-one","task-1"));
        assertEquals("reminder:"+first,ReminderEngine.prefKey(first));
        assertEquals(ReminderEngine.requestCode(first),ReminderEngine.requestCode(first));
        assertTrue(ReminderEngine.requestCode(first)>=0);
    }
}
