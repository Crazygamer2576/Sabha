package app.sabha.personal;

import org.junit.Test;
import static org.junit.Assert.*;

/** Offline parser regressions; device installer and GitHub redirects still
 * require controlled Android testing before a live channel is activated. */
public class GitHubApkUpdateTest {
    private static final String REPO="example/sabha";
    private String feed(String repo,String version,long code){
        String base="https://github.com/"+repo+"/releases/download/v"+version+"/sabha-";
        return "{\"package\":\"app.sabha.personal\",\"version\":\""+version+
            "\",\"versionCode\":"+code+",\"changelog\":\"A safe update\",\"arm64_url\":\""+base+
            "arm64-v8a.apk\",\"arm32_url\":\""+base+
            "armeabi-v7a.apk\",\"sha256\":{\"arm64-v8a\":\""+"a".repeat(64)+
            "\",\"armeabi-v7a\":\""+"b".repeat(64)+"\"},\"size\":{\"arm64-v8a\":7000,\"armeabi-v7a\":6000}}";
    }
    @Test public void acceptsStrictMatchingReleaseAndSelectsCpu() throws Exception {
        GitHubApkUpdate.Feed f=GitHubApkUpdate.parse(feed(REPO,"1.22.0",1022000),REPO,
            "1.21-call-ui-custom-reminders-test",22);
        assertEquals("1.22.0",f.version);
        assertEquals(1022000,f.code);
        assertEquals(7000,f.forAbi(new String[]{"arm64-v8a","armeabi-v7a"}).size);
        assertEquals(6000,f.forAbi(new String[]{"armeabi-v7a"}).size);
        assertNull(f.forAbi(new String[]{"x86_64"}));
        assertNull(GitHubApkUpdate.parse(feed(REPO,"1.22.0",1022000),REPO,"1.22.0",1022000));
    }
    @Test public void blocksWrongRepositoryTraversalAndUnexpectedHash() throws Exception {
        assertThrows(Exception.class,()->GitHubApkUpdate.parse(feed("other/sabha","1.22.0",1022000),REPO,"1.21.0",22));
        assertThrows(Exception.class,()->GitHubApkUpdate.parse(feed(REPO,"1.22.0",1022000).replace("github.com/","evil.example/"),REPO,"1.21.0",22));
        assertThrows(Exception.class,()->GitHubApkUpdate.parse(feed(REPO,"1.22.0",1022000).replace("a".repeat(64),"x".repeat(64)),REPO,"1.21.0",22));
        assertThrows(Exception.class,()->GitHubApkUpdate.parse(feed(REPO,"1.22.0",1022000).replace("7000","100000001"),REPO,"1.21.0",22));
    }
    @Test public void enforcesSemverAsWellAsIncreasingAndroidCode() throws Exception {
        assertFalse(GitHubApkUpdate.newer("1.20.0","1.21-call-ui-custom-reminders-test"));
        assertTrue(GitHubApkUpdate.newer("1.22.0","1.21-call-ui-custom-reminders-test"));
        assertTrue(GitHubApkUpdate.newer("1.22.0","1.22.0-test-bootstrap"));
        assertFalse(GitHubApkUpdate.newer("1.21.0","1.22.0-test-bootstrap"));
        assertNull(GitHubApkUpdate.parse(feed(REPO,"1.20.0",1020000),REPO,"1.21.0",22));
        assertNull(GitHubApkUpdate.parse(feed(REPO,"1.22.0",1022000).replace("\"versionCode\":1022000","\"versionCode\":22"),REPO,"1.21.0",22));
    }
}
