package app.sabha.personal;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.os.Build;
import android.os.Bundle;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import org.json.JSONObject;
import java.util.Locale;

/** Full-screen, call-shaped task reminder. NOT a telephone call.
 * Android controls whether a full-screen intent may appear over the lock screen;
 * its heads-up notification still exposes Accept and Decline when disallowed. */
public final class ReminderCallActivity extends Activity {
    private Ringtone ringtone;
    private TextToSpeech speech;
    private String key,name;
    private boolean accepted=false;
    private TextView status;
    private Button accept,decline;
    private final int ink=Color.rgb(12,19,32),muted=Color.rgb(174,188,211),gold=Color.rgb(238,197,119);
    private int dp(float x){return (int)(getResources().getDisplayMetrics().density*x+0.5f);}
    private GradientDrawable background(int color,int border){
        GradientDrawable d=new GradientDrawable();d.setColor(color);d.setCornerRadius(dp(20));
        if(border!=0)d.setStroke(dp(1),border);return d;
    }
    private TextView text(String value,int size,int color,boolean bold){
        TextView t=new TextView(this);t.setText(value);t.setTextSize(size);t.setTextColor(color);
        t.setGravity(Gravity.CENTER);if(bold)t.setTypeface(Typeface.DEFAULT,Typeface.BOLD);return t;
    }
    @Override public void onCreate(Bundle state){
        super.onCreate(state);
        if(Build.VERSION.SDK_INT>=27){setShowWhenLocked(true);setTurnScreenOn(true);}
        else getWindow().addFlags(0x00080000|0x00200000);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON|WindowManager.LayoutParams.FLAG_FULLSCREEN);
        key=getIntent().getStringExtra("key");
        JSONObject row=key==null?null:ReminderEngine.get(this,key);
        if(row==null||!row.optBoolean("delivered")){finish();return;}
        name=row.optString("name","Task reminder");
        if(name.trim().isEmpty())name="Task reminder";
        showCall();
        try{
            ringtone=RingtoneManager.getRingtone(this,RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE));
            if(ringtone!=null){if(Build.VERSION.SDK_INT>=28)ringtone.setLooping(true);ringtone.play();}
        }catch(Exception ignored){}
        status.postDelayed(()->{if(ringtone!=null)ringtone.stop();},60000);
        status.postDelayed(this::finishIfDismissedElseCheck,800);
        if(getIntent().getBooleanExtra("answer",false))status.post(this::answer);
    }
    private void finishIfDismissedElseCheck(){
        if(isFinishing()||isDestroyed()||accepted)return;
        // The notification Decline action is a BroadcastReceiver; if the
        // full-screen Activity is also visible, close it after that action.
        if(ReminderEngine.get(this,key)==null){finish();return;}
        status.postDelayed(this::finishIfDismissedElseCheck,800);
    }
    private void showCall(){
        // The task is the caller/title, not a secondary line under a generic heading.
        LinearLayout root=new LinearLayout(this);root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER_HORIZONTAL);root.setPadding(dp(22),dp(30),dp(22),dp(28));
        root.setBackgroundColor(ink);
        TextView top=text("SABHA  ·  REMINDER CALL",12,gold,true);
        top.setLetterSpacing(.15f);root.addView(top,new LinearLayout.LayoutParams(-1,dp(50)));
        TextView icon=text("☎",58,gold,false);icon.setContentDescription("Incoming task reminder");
        LinearLayout.LayoutParams iconParams=new LinearLayout.LayoutParams(dp(112),dp(112));
        iconParams.topMargin=dp(22);iconParams.gravity=Gravity.CENTER_HORIZONTAL;
        icon.setBackground(background(Color.rgb(31,42,60),Color.rgb(95,82,60)));
        root.addView(icon,iconParams);
        TextView prompt=text("YOUR TASK IS CALLING",13,muted,true);prompt.setLetterSpacing(.12f);
        LinearLayout.LayoutParams pp=new LinearLayout.LayoutParams(-1,dp(58));pp.topMargin=dp(12);root.addView(prompt,pp);
        ScrollView titleScroll=new ScrollView(this);titleScroll.setFillViewport(true);
        TextView task=text(name,Math.min(name.length()>75?27:34,34),Color.WHITE,true);
        task.setPadding(dp(12),dp(20),dp(12),dp(20));task.setContentDescription("Reminder task: "+name);
        titleScroll.addView(task,new ScrollView.LayoutParams(-1,-1));
        LinearLayout.LayoutParams taskParams=new LinearLayout.LayoutParams(-1,0,1);taskParams.bottomMargin=dp(12);
        root.addView(titleScroll,taskParams);
        status=text("Decline dismisses · Accept reads the task aloud",14,muted,false);
        root.addView(status,new LinearLayout.LayoutParams(-1,dp(56)));
        LinearLayout actions=new LinearLayout(this);actions.setGravity(Gravity.CENTER);actions.setOrientation(LinearLayout.HORIZONTAL);
        decline=new Button(this);decline.setText("DECLINE");decline.setTextColor(Color.WHITE);
        decline.setTextSize(15);decline.setAllCaps(false);
        decline.setBackground(background(Color.rgb(102,44,53),0));
        accept=new Button(this);accept.setText("ACCEPT");accept.setTextColor(ink);
        accept.setTextSize(15);accept.setAllCaps(false);
        accept.setBackground(background(Color.rgb(185,226,192),0));
        LinearLayout.LayoutParams left=new LinearLayout.LayoutParams(0,dp(72),1);
        LinearLayout.LayoutParams right=new LinearLayout.LayoutParams(0,dp(72),1);right.leftMargin=dp(12);
        actions.addView(decline,left);actions.addView(accept,right);
        root.addView(actions,new LinearLayout.LayoutParams(-1,dp(72)));
        TextView foot=text("An alert from Sabha · No telephone call is placed",11,muted,false);
        LinearLayout.LayoutParams fp=new LinearLayout.LayoutParams(-1,dp(38));fp.topMargin=dp(12);root.addView(foot,fp);
        setContentView(root);
        decline.setOnClickListener(v->dismiss());
        accept.setOnClickListener(v->answer());
    }
    private void answer(){
        if(accepted||key==null)return;
        accepted=true;
        if(ringtone!=null)ringtone.stop();
        ReminderEngine.remove(this,key);
        accept.setEnabled(false);decline.setEnabled(false);
        status.setText("Reading your task aloud…");
        speech=new TextToSpeech(this,code->{
            if(code!=TextToSpeech.SUCCESS||speech==null){
                runOnUiThread(()->{status.setText("Speech unavailable. Your task is shown above.");decline.setText("CLOSE");decline.setEnabled(true);});
                return;
            }
            int language=speech.setLanguage(Locale.forLanguageTag("en-IN"));
            if(language==TextToSpeech.LANG_MISSING_DATA||language==TextToSpeech.LANG_NOT_SUPPORTED)
                speech.setLanguage(Locale.ENGLISH);
            speech.setOnUtteranceProgressListener(new UtteranceProgressListener(){
                @Override public void onStart(String id){}
                @Override public void onDone(String id){runOnUiThread(()->{if(!isFinishing())finish();});}
                @Override public void onError(String id){runOnUiThread(()->{status.setText("Could not read aloud. Your task is shown above.");decline.setText("CLOSE");decline.setEnabled(true);});}
            });
            if(speech.speak("Reminder: "+name,TextToSpeech.QUEUE_FLUSH,null,"sabha-task-read")==TextToSpeech.ERROR)
                runOnUiThread(()->{status.setText("Could not read aloud. Your task is shown above.");decline.setText("CLOSE");decline.setEnabled(true);});
        });
    }
    private void dismiss(){if(key!=null)ReminderEngine.remove(this,key);finish();}
    @Override protected void onNewIntent(Intent intent){super.onNewIntent(intent);setIntent(intent);if(intent.getBooleanExtra("answer",false))answer();}
    @Override public void onBackPressed(){dismiss();}
    @Override protected void onDestroy(){if(ringtone!=null)ringtone.stop();if(speech!=null){speech.stop();speech.shutdown();}super.onDestroy();}
}
