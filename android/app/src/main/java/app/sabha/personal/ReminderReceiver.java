package app.sabha.personal;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Person;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import org.json.JSONObject;

public final class ReminderReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context c,Intent intent){
        if(intent==null)return;
        String action=intent.getAction();
        if(Intent.ACTION_BOOT_COMPLETED.equals(action)||AlarmManagerExactAction.equals(action)){
            ReminderEngine.reschedule(c);return;
        }
        String key=intent.getStringExtra("key");
        if(key==null||key.isEmpty())return;
        if(ReminderEngine.ACTION_DECLINE.equals(action)){
            ReminderEngine.remove(c,key);return;
        }
        if(!ReminderEngine.ACTION_DUE.equals(action))return;
        JSONObject row=ReminderEngine.get(c,key);
        if(row==null||row.optBoolean("delivered"))return;
        long at=row.optLong("at",0),now=System.currentTimeMillis();
        if(at>now+60000 || now-at>5*60000){ReminderEngine.remove(c,key);return;}
        try{row.put("delivered",true);}catch(Exception ignored){}
        ReminderEngine.prefs(c).edit().putString(ReminderEngine.prefKey(key),row.toString()).apply();
        if(!ReminderEngine.notifications(c))return;
        ReminderEngine.channel(c);
        String name=row.optString("name","Task reminder");
        Intent open=new Intent(c,ReminderCallActivity.class).putExtra("key",key)
          .setAction("app.sabha.personal.REMINDER_OPEN")
          .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK|Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent openPending=PendingIntent.getActivity(c,ReminderEngine.requestCode(key),open,ReminderEngine.FLAGS);
        Intent answerOpen=new Intent(c,ReminderCallActivity.class).putExtra("key",key)
          .putExtra("answer",true).setAction("app.sabha.personal.REMINDER_ANSWER")
          .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK|Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent answerPending=PendingIntent.getActivity(c,ReminderEngine.requestCode(key),answerOpen,ReminderEngine.FLAGS);
        PendingIntent decline=PendingIntent.getBroadcast(c,ReminderEngine.requestCode(key),
          ReminderEngine.intent(c,ReminderEngine.ACTION_DECLINE,key),ReminderEngine.FLAGS);
        Notification.Builder b=Build.VERSION.SDK_INT>=26?new Notification.Builder(c,ReminderEngine.CHANNEL):new Notification.Builder(c);
        b.setSmallIcon(android.R.drawable.ic_lock_idle_alarm).setContentTitle(name)
          .setContentText("Sabha reminder · Accept to hear the task")
          .setCategory(Notification.CATEGORY_CALL).setPriority(Notification.PRIORITY_MAX)
          .setVisibility(Notification.VISIBILITY_PUBLIC).setAutoCancel(false)
          .setContentIntent(openPending).setFullScreenIntent(openPending,true);
        // Android 12+ renders its own incoming-call controls with the task as
        // the caller name. Older phones keep explicit notification actions.
        // The full-screen Activity remains the foreground/lock-screen UI when
        // permitted; a heads-up notification is the OS-controlled fallback.
        boolean styled=false;
        if(Build.VERSION.SDK_INT>=31){
            try{
                b.setStyle(Notification.CallStyle.forIncomingCall(
                    new Person.Builder().setName(name).build(),decline,answerPending));
                styled=true;
            }catch(RuntimeException ignored){/* OEM call-style restrictions: keep explicit actions. */}
        }
        if(!styled){
            b.setStyle(new Notification.BigTextStyle().bigText(name+"\nAccept reads it aloud · Decline dismisses"))
              .addAction(android.R.drawable.ic_menu_close_clear_cancel,"Decline",decline)
              .addAction(android.R.drawable.ic_menu_call,"Accept · read aloud",answerPending);
        }
        NotificationManager manager=(NotificationManager)c.getSystemService(Context.NOTIFICATION_SERVICE);
        if(manager!=null)manager.notify(ReminderEngine.notificationId(key),b.build());
    }
    private static final String AlarmManagerExactAction="android.app.action.SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED";
}
