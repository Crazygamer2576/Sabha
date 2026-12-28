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
import android.widget.FrameLayout;
import android.widget.ImageView;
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
    private TextView declineLabel;
    private Typeface bodyFace,strongFace,yatraFace;
    private final int ink=Color.rgb(33,23,25),muted=Color.rgb(214,186,167),gold=Color.rgb(233,188,132);
    private int dp(float x){return (int)(getResources().getDisplayMetrics().density*x+0.5f);}
    private GradientDrawable background(int color,int border){
        GradientDrawable d=new GradientDrawable();d.setColor(color);d.setCornerRadius(dp(20));
        if(border!=0)d.setStroke(dp(1),border);return d;
    }
    private TextView text(String value,int size,int color,boolean bold){
        TextView t=new TextView(this);t.setText(value);t.setTextSize(size);t.setTextColor(color);
        t.setGravity(Gravity.CENTER);
        if(bold&&strongFace!=null)t.setTypeface(strongFace);
        else if(!bold&&bodyFace!=null)t.setTypeface(bodyFace);
        else if(bold)t.setTypeface(Typeface.DEFAULT,Typeface.BOLD);
        return t;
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
    private GradientDrawable circle(int fill,int border){
        GradientDrawable d=new GradientDrawable();d.setShape(GradientDrawable.OVAL);
        d.setColor(fill);if(border!=0)d.setStroke(dp(1),border);return d;
    }
    private void showCall(){
        // This is a task reminder, never a real telephone call. Retain the
        // original Accept/Decline, 60-second ringtone cap and TTS flow.
        try{
            bodyFace=Typeface.createFromAsset(getAssets(),"fonts/space-grotesk-regular.ttf");
            strongFace=Typeface.createFromAsset(getAssets(),"fonts/space-grotesk-semibold.ttf");
            yatraFace=Typeface.createFromAsset(getAssets(),"fonts/yatra-one.ttf");
        }catch(RuntimeException ignored){/* Android system typefaces stay usable. */}
        LinearLayout root=new LinearLayout(this);root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER_HORIZONTAL);root.setPadding(dp(22),dp(28),dp(22),dp(24));
        GradientDrawable backdrop=new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,
            new int[]{Color.rgb(49,28,29),Color.rgb(36,23,25),Color.rgb(22,15,15)});
        root.setBackground(backdrop);

        LinearLayout head=new LinearLayout(this);head.setGravity(Gravity.CENTER_VERTICAL);
        head.setOrientation(LinearLayout.HORIZONTAL);
        TextView seal=text("स",26,gold,false);
        if(yatraFace!=null)seal.setTypeface(yatraFace);
        seal.setBackground(circle(Color.TRANSPARENT,Color.rgb(207,163,109)));
        head.addView(seal,new LinearLayout.LayoutParams(dp(41),dp(41)));
        LinearLayout identity=new LinearLayout(this);identity.setOrientation(LinearLayout.VERTICAL);
        LinearLayout.LayoutParams ident=new LinearLayout.LayoutParams(0,-2,1);ident.leftMargin=dp(11);
        TextView brand=text("सभा",29,gold,false);brand.setGravity(Gravity.START);
        if(yatraFace!=null)brand.setTypeface(yatraFace);
        identity.addView(brand);
        TextView subtitle=text("Your daily space",11,Color.rgb(214,185,149),false);
        subtitle.setGravity(Gravity.START);identity.addView(subtitle);head.addView(identity,ident);
        TextView label=text("Task reminder",11,muted,false);
        label.setPadding(dp(10),dp(6),dp(10),dp(6));
        label.setBackground(background(Color.rgb(40,25,27),Color.rgb(147,109,92)));
        head.addView(label);
        root.addView(head,new LinearLayout.LayoutParams(-1,dp(62)));

        // Keep Answer and Decline fixed and tappable on small phones or at
        // large display/font sizes; the task area can scroll independently.
        ScrollView middleScroll=new ScrollView(this);middleScroll.setFillViewport(true);
        middleScroll.setVerticalScrollBarEnabled(false);
        LinearLayout middle=new LinearLayout(this);middle.setOrientation(LinearLayout.VERTICAL);
        middle.setGravity(Gravity.CENTER);
        middleScroll.addView(middle,new ScrollView.LayoutParams(-1,-2));
        root.addView(middleScroll,new LinearLayout.LayoutParams(-1,0,1));
        FrameLayout orbit=new FrameLayout(this);
        for(int diameter:new int[]{150,130,112}){
            View ring=new View(this);
            ring.setBackground(circle(diameter==112?Color.rgb(109,65,61):Color.TRANSPARENT,
                diameter==112?Color.rgb(188,142,104):Color.rgb(94,55,49)));
            FrameLayout.LayoutParams r=new FrameLayout.LayoutParams(dp(diameter),dp(diameter),Gravity.CENTER);
            orbit.addView(ring,r);
        }
        ImageView phone=new ImageView(this);
        phone.setImageResource(android.R.drawable.ic_menu_call);phone.setColorFilter(Color.rgb(242,210,160));
        phone.setContentDescription("Task reminder is ringing");
        FrameLayout.LayoutParams ip=new FrameLayout.LayoutParams(dp(57),dp(57),Gravity.CENTER);
        orbit.addView(phone,ip);
        middle.addView(orbit,new LinearLayout.LayoutParams(dp(150),dp(150)));
        TextView kicker=text("A reminder for you",12,gold,true);
        LinearLayout.LayoutParams kp=new LinearLayout.LayoutParams(-1,dp(38));kp.topMargin=dp(20);
        middle.addView(kicker,kp);
        ScrollView titleScroll=new ScrollView(this);titleScroll.setFillViewport(true);
        TextView task=text(name,name.length()>75?27:34,Color.rgb(255,240,216),true);
        task.setPadding(dp(7),dp(6),dp(7),dp(6));task.setContentDescription("Reminder task: "+name);
        titleScroll.addView(task,new ScrollView.LayoutParams(-1,-1));
        int titleHeight=name.length()>75?132:name.length()>28?96:68;
        middle.addView(titleScroll,new LinearLayout.LayoutParams(-1,dp(titleHeight)));
        TextView sub=text("Your task is calling.",16,muted,false);
        middle.addView(sub,new LinearLayout.LayoutParams(-1,dp(34)));
        status=text("Ringing · scheduled task",13,Color.rgb(235,205,166),false);
        status.setPadding(dp(15),0,dp(15),0);
        status.setBackground(background(Color.rgb(42,27,29),Color.rgb(139,102,90)));
        LinearLayout.LayoutParams sp=new LinearLayout.LayoutParams(-2,dp(41));sp.topMargin=dp(19);
        middle.addView(status,sp);

        TextView hint=text("Answer to hear the task read aloud.\nDecline to dismiss it.",13,muted,false);
        LinearLayout.LayoutParams hp=new LinearLayout.LayoutParams(-1,dp(58));hp.bottomMargin=dp(10);
        root.addView(hint,hp);
        LinearLayout actions=new LinearLayout(this);actions.setOrientation(LinearLayout.HORIZONTAL);
        actions.setGravity(Gravity.CENTER);
        LinearLayout left=new LinearLayout(this);left.setGravity(Gravity.CENTER);
        left.setOrientation(LinearLayout.VERTICAL);
        decline=new Button(this);decline.setText("☎");decline.setTextSize(28);
        decline.setTextColor(Color.WHITE);decline.setAllCaps(false);
        decline.setContentDescription("Decline task reminder");
        decline.setBackground(circle(Color.rgb(159,69,80),0));
        decline.setRotation(135);
        left.addView(decline,new LinearLayout.LayoutParams(dp(68),dp(68)));
        declineLabel=text("Decline",14,Color.rgb(244,227,207),true);
        LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(-1,dp(31));
        left.addView(declineLabel,lp);
        LinearLayout right=new LinearLayout(this);right.setGravity(Gravity.CENTER);
        right.setOrientation(LinearLayout.VERTICAL);
        accept=new Button(this);accept.setText("☎");accept.setTextSize(28);
        accept.setTextColor(Color.WHITE);accept.setAllCaps(false);
        accept.setContentDescription("Answer and read task aloud");
        accept.setBackground(circle(Color.rgb(125,168,140),0));
        right.addView(accept,new LinearLayout.LayoutParams(dp(68),dp(68)));
        right.addView(text("Answer",14,Color.rgb(244,227,207),true),
            new LinearLayout.LayoutParams(-1,dp(31)));
        actions.addView(left,new LinearLayout.LayoutParams(0,dp(99),1));
        actions.addView(right,new LinearLayout.LayoutParams(0,dp(99),1));
        root.addView(actions,new LinearLayout.LayoutParams(-1,dp(99)));
        TextView foot=text("Sabha task reminder · not a telephone call",11,muted,false);
        LinearLayout.LayoutParams fp=new LinearLayout.LayoutParams(-1,dp(43));fp.topMargin=dp(17);
        root.addView(foot,fp);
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
                runOnUiThread(()->{status.setText("Speech unavailable. Your task is shown above.");declineLabel.setText("Close");decline.setContentDescription("Close task reminder");decline.setEnabled(true);});
                return;
            }
            int language=speech.setLanguage(Locale.forLanguageTag("en-IN"));
            if(language==TextToSpeech.LANG_MISSING_DATA||language==TextToSpeech.LANG_NOT_SUPPORTED)
                speech.setLanguage(Locale.ENGLISH);
            speech.setOnUtteranceProgressListener(new UtteranceProgressListener(){
                @Override public void onStart(String id){}
                @Override public void onDone(String id){runOnUiThread(()->{if(!isFinishing())finish();});}
                @Override public void onError(String id){runOnUiThread(()->{status.setText("Could not read aloud. Your task is shown above.");declineLabel.setText("Close");decline.setContentDescription("Close task reminder");decline.setEnabled(true);});}
            });
            if(speech.speak("Reminder: "+name,TextToSpeech.QUEUE_FLUSH,null,"sabha-task-read")==TextToSpeech.ERROR)
                runOnUiThread(()->{status.setText("Could not read aloud. Your task is shown above.");declineLabel.setText("Close");decline.setContentDescription("Close task reminder");decline.setEnabled(true);});
        });
    }
    private void dismiss(){if(key!=null)ReminderEngine.remove(this,key);finish();}
    @Override protected void onNewIntent(Intent intent){super.onNewIntent(intent);setIntent(intent);if(intent.getBooleanExtra("answer",false))answer();}
    @Override public void onBackPressed(){dismiss();}
    @Override protected void onDestroy(){if(ringtone!=null)ringtone.stop();if(speech!=null){speech.stop();speech.shutdown();}super.onDestroy();}
}
