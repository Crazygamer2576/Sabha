package app.sabha.personal;

import android.content.Intent;
import org.json.JSONArray;
import android.os.Build;
import android.Manifest;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name="SabhaReminders")
public final class RemindersPlugin extends Plugin {
    @PluginMethod public void schedule(PluginCall call){
        String account=call.getString("account"),id=call.getString("id"),name=call.getString("name");
        Long at=call.getLong("at");
        try{
            ReminderEngine.save(getContext(),account,id,name,at==null?0:at);
            call.resolve();
        }catch(Exception error){call.reject(error.getMessage()==null?"Android could not schedule this alarm.":error.getMessage());}
    }
    @PluginMethod public void remove(PluginCall call){
        String account=call.getString("account"),id=call.getString("id");
        if(account==null||id==null){call.reject("Missing reminder ID");return;}
        ReminderEngine.remove(getContext(),ReminderEngine.key(account,id));call.resolve();
    }
    @PluginMethod public void reconcile(PluginCall call){
        try {ReminderEngine.reconcile(getContext(),call.getString("account"),call.getArray("calls"));call.resolve();}
        catch(Exception error){call.reject(error.getMessage()==null?"Could not activate reminders on this device.":error.getMessage());}
    }
    @PluginMethod public void access(PluginCall call){
        JSObject result=new JSObject();result.put("notifications",ReminderEngine.notifications(getContext()));
        result.put("exact",ReminderEngine.exact(getContext()));
        call.resolve(result);
    }
    @PluginMethod public void requestAccess(PluginCall call){
        // Permission dialogs and Android settings launches must originate on the UI thread.
        if(getActivity()==null){call.reject("Android activity unavailable; reopen Sabha and retry.");return;}
        getActivity().runOnUiThread(()->{
            try {
                if(Build.VERSION.SDK_INT>=33&&!ReminderEngine.notifications(getContext())){
                    getActivity().requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},2098);
                }else ReminderEngine.openAccessSettings(getContext());
                call.resolve();
            }catch(Exception error){call.reject("Could not open Android reminder permissions.");}
        });
    }
}
