package app.sabha.personal;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import org.json.JSONObject;
import java.util.HashSet;
import java.util.Set;
import org.json.JSONArray;

/** Explicit one-shot, owner-scheduled task alarms. Android's notification/alarms access is mandatory. */
final class ReminderEngine {
    static final String CHANNEL="sabha_task_calls_v18";
    static final String PREF="sabha_task_calls_v18";
    static final String ACTION_DUE="app.sabha.personal.REMINDER_DUE";
    static final String ACTION_DECLINE="app.sabha.personal.REMINDER_DECLINE";
    static final int FLAGS=PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
    private ReminderEngine(){}
    static SharedPreferences prefs(Context c){return c.getSharedPreferences(PREF,Context.MODE_PRIVATE);}
    static boolean notifications(Context c){
        NotificationManager manager=(NotificationManager)c.getSystemService(Context.NOTIFICATION_SERVICE);
        return manager!=null && (Build.VERSION.SDK_INT<24 || manager.areNotificationsEnabled());
    }
    static boolean exact(Context c){
        AlarmManager am=(AlarmManager)c.getSystemService(Context.ALARM_SERVICE);
        return am!=null && (Build.VERSION.SDK_INT<31 || am.canScheduleExactAlarms());
    }
    static String accessProblem(Context c){
        if(!notifications(c))return "Allow Sabha notifications in Android settings, then save the reminder again.";
        if(!exact(c))return "Allow Sabha alarms and reminders in Android settings, then save the reminder again.";
        return null;
    }
    static String key(String account,String id){return account+":"+id;}
    static String prefKey(String key){return "reminder:"+key;}
    static int requestCode(String key){return key.hashCode() & 0x7fffffff;}
    static int notificationId(String key){return requestCode(key);}
    static JSONObject get(Context c,String key){
        try{return new JSONObject(prefs(c).getString(prefKey(key),""));}
        catch(Exception ignored){return null;}
    }
    static Intent intent(Context c,String action,String key){
        Intent i=new Intent(c,ReminderReceiver.class).setAction(action).putExtra("key",key);
        // Distinguish Android PendingIntents for different keys, regardless of extras.
        i.setData(Uri.parse("sabha-reminder://local/"+Uri.encode(key)+"/"+action));
        return i;
    }
    static PendingIntent dueIntent(Context c,String key){return PendingIntent.getBroadcast(c,requestCode(key),intent(c,ACTION_DUE,key),FLAGS);}
    static void cancelAlarm(Context c,String key){
        AlarmManager manager=(AlarmManager)c.getSystemService(Context.ALARM_SERVICE);
        if(manager!=null)manager.cancel(dueIntent(c,key));
    }
    static synchronized void remove(Context c,String key){
        cancelAlarm(c,key);
        prefs(c).edit().remove(prefKey(key)).apply();
        NotificationManager manager=(NotificationManager)c.getSystemService(Context.NOTIFICATION_SERVICE);
        if(manager!=null)manager.cancel(notificationId(key));
    }
    static synchronized void save(Context c,String account,String id,String name,long at){
        if(account==null||!account.matches("[a-fA-F0-9-]{36}")||id==null||id.length()>160||id.isEmpty()||
            name==null||name.trim().isEmpty()||name.length()>300||at<=System.currentTimeMillis()||
            at>System.currentTimeMillis()+366L*24*60*60*1000)throw new IllegalArgumentException("Choose a task and a future time within one year.");
        String problem=accessProblem(c);
        if(problem!=null)throw new IllegalStateException(problem);
        String key=key(account,id);
        JSONObject row=new JSONObject();
        try{row.put("account",account);row.put("id",id);row.put("name",name);row.put("at",at);row.put("delivered",false);}
        catch(Exception e){throw new IllegalArgumentException("Reminder could not be saved.");}
        // Alarm first; if scheduling fails the previous stored reminder remains intact.
        AlarmManager am=(AlarmManager)c.getSystemService(Context.ALARM_SERVICE);
        if(am==null)throw new IllegalStateException("Android alarm service unavailable.");
        am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,at,dueIntent(c,key));
        if(!prefs(c).edit().putString(prefKey(key),row.toString()).commit()){
            cancelAlarm(c,key);throw new IllegalStateException("Could not persist reminder; no alarm was kept.");
        }
    }
    static synchronized void reconcile(Context c,String account,JSONArray calls){
        if(account==null||!account.matches("[a-fA-F0-9-]{36}")||calls==null||calls.length()>100)
            throw new IllegalArgumentException("Invalid reminder list.");
        String problem=accessProblem(c);
        if(problem!=null&&calls.length()>0)throw new IllegalStateException(problem);
        Set<String> keep=new HashSet<>();
        for(int i=0;i<calls.length();i++){
            JSONObject row=calls.optJSONObject(i);
            if(row==null)throw new IllegalArgumentException("Invalid reminder row.");
            String id=row.optString("id",""),name=row.optString("name","");
            long at=row.optLong("at",0);
            if(!id.isEmpty()&&at>System.currentTimeMillis()){
                save(c,account,id,name,at);keep.add(key(account,id));
            }
        }
        for(String pref:prefs(c).getAll().keySet()){
            if(!pref.startsWith("reminder:"+account+":"))continue;
            String key=pref.substring("reminder:".length());
            if(!keep.contains(key)){
                JSONObject old=get(c,key);
                // Do not erase a ringing alert just because the owner opened Sabha.
                if(old!=null&&old.optBoolean("delivered")&&
                    System.currentTimeMillis()-old.optLong("at",0)<60*60000)continue;
                remove(c,key);
            }
        }
    }
    static void channel(Context c){
        if(Build.VERSION.SDK_INT<26)return;
        NotificationManager manager=(NotificationManager)c.getSystemService(Context.NOTIFICATION_SERVICE);
        if(manager==null)return;
        NotificationChannel ch=new NotificationChannel(CHANNEL,"Task reminder calls",NotificationManager.IMPORTANCE_HIGH);
        ch.setDescription("Owner-scheduled task reminders using the phone's default incoming-call ringtone");
        Uri ringtone=RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
        if(ringtone!=null)ch.setSound(ringtone,new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
        ch.enableVibration(true);ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        manager.createNotificationChannel(ch);
    }
    static void reschedule(Context c){
        for(String k:prefs(c).getAll().keySet()){
            if(!k.startsWith("reminder:"))continue;
            String key=k.substring("reminder:".length());
            JSONObject row=get(c,key);
            if(row==null){prefs(c).edit().remove(k).apply();continue;}
            long at=row.optLong("at",0);
            if(row.optBoolean("delivered")||at<=System.currentTimeMillis())continue;
            if(!exact(c))continue;
            try{((AlarmManager)c.getSystemService(Context.ALARM_SERVICE)).setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,at,dueIntent(c,key));}
            catch(SecurityException ignored){/* User revoked access; no false delivery claim. */}
        }
    }
    static void openAccessSettings(Context c){
        Intent intent;
        if(!notifications(c)) intent=new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE,c.getPackageName());
        else if(Build.VERSION.SDK_INT>=31&&!exact(c)) intent=new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM).setData(Uri.parse("package:"+c.getPackageName()));
        else intent=new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).setData(Uri.parse("package:"+c.getPackageName()));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);c.startActivity(intent);
    }
}
