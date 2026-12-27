package app.sabha.personal;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Non-exported receiver: only an app-created PendingIntent can enqueue a tick. */
public final class WidgetToggleReceiver extends BroadcastReceiver {
    static final String ACTION="app.sabha.personal.WIDGET_TOGGLE";
    @Override public void onReceive(Context context,Intent intent){
        if(intent==null||!ACTION.equals(intent.getAction()))return;
        String type=intent.getStringExtra("type");int index=intent.getIntExtra("index",-1);
        if(type!=null)SabhaWidgetState.queue(context,type,index);
        // Never mark the original or claim cloud sync while the app is locked.
    }
}
