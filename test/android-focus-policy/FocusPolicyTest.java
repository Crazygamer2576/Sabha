package app.sabha.personal;

import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;

public final class FocusPolicyTest {
    private static void check(boolean ok, String message) {
        if (!ok) throw new AssertionError(message);
    }
    public static void main(String[] args) {
        int start=FocusPolicy.DEFAULT_START,end=FocusPolicy.DEFAULT_END;
        check(!FocusPolicy.inWindow(start-1,start,end),"starts at exactly 21:30 IST");
        check(FocusPolicy.inWindow(start,start,end),"21:30 included");
        check(FocusPolicy.inWindow(0,start,end),"midnight included");
        check(FocusPolicy.inWindow(end-1,start,end),"05:29 included");
        check(!FocusPolicy.inWindow(end,start,end),"05:30 excluded");
        check(!FocusPolicy.inWindow(0,0,0),"equal endpoints disabled, not all day");
        check(FocusPolicy.inWindow(600,600,900)&&!FocusPolicy.inWindow(900,600,900),"daytime interval");
        Set<String> chosen = new HashSet<>(Arrays.asList("com.example.social",
            "com.google.android.dialer", "com.example.alarms", "com.android.settings", "app.sabha.personal"));
        Set<String> critical=new HashSet<>(Arrays.asList("com.example.alarms"));
        check(FocusPolicy.shouldReturnHome(true,"com.example.social",chosen,critical,start,start,end),"selected app only during window");
        check(!FocusPolicy.shouldReturnHome(false,"com.example.social",chosen,critical,start,start,end),"opt-in OFF by default");
        check(!FocusPolicy.shouldReturnHome(true,"com.example.social",chosen,null,start,start,end),"fails closed if safety discovery fails");
        check(!FocusPolicy.shouldReturnHome(true,"com.example.social",chosen,critical,end,start,end),"no interruption outside hours");
        for(String pkg : Arrays.asList("com.google.android.dialer","com.example.alarms","com.android.settings","app.sabha.personal"))
            check(!FocusPolicy.shouldReturnHome(true,pkg,chosen,critical,start,start,end),"protected app: "+pkg);
        check(!FocusPolicy.shouldReturnHome(true,"com.example.other",chosen,critical,start,start,end),"unselected apps ignored");
        System.out.println("PASS: Android focus policy is opt-in, timed, selected-app-only and exempts calls/alarms/settings/Sabha");
    }
}
