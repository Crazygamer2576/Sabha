package app.sabha.personal;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Narrow bridge: widget-only SharedPreferences mirror; original data stays in WebView. */
@CapacitorPlugin(name="SabhaWidgets")
public final class WidgetsPlugin extends Plugin {
    @PluginMethod public void publish(PluginCall call){
        JSObject snapshot=call.getObject("snapshot");
        try {
            if(!SabhaWidgetState.publish(getContext(),snapshot))
                call.reject("Widget has pending edits for another account, or could not save its local mirror.");
            else call.resolve();
        }catch(JSONException error){call.reject("Widget snapshot is invalid; older data was kept.");}
    }
    @PluginMethod public void pending(PluginCall call){
        JSObject result=new JSObject();
        result.put("account",SabhaWidgetState.snapshot(getContext()).optString("account"));
        try{result.put("edits",new JSONArray(SabhaWidgetState.pending(getContext()).toString()));}
        catch(JSONException error){call.reject("Widget pending actions could not be read.");return;}
        call.resolve(result);
    }
    @PluginMethod public void acknowledge(PluginCall call){
        String account=call.getString("account"),tokenText=call.getString("token");
        long token;
        try{token=Long.parseLong(tokenText==null?"":tokenText);}
        catch(NumberFormatException error){call.reject("Invalid widget action token.");return;}
        if(account==null||!SabhaWidgetState.acknowledge(getContext(),account,token)){
            call.reject("Widget action changed or could not be acknowledged. The pending entry was kept.");return;
        }
        call.resolve();
    }
}
