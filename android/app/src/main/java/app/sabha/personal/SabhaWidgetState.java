package app.sabha.personal;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.view.View;
import android.widget.RemoteViews;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Device-only, deliberately visible widget mirror, NOT a cloud sync receipt. */
final class SabhaWidgetState {
    private static final String STORE="sabha-widget-mirror-v1";
    static final int[] ROWS={R.id.widget_row_1,R.id.widget_row_2,R.id.widget_row_3,R.id.widget_row_4};
    private static final int[] CHECKS={R.id.widget_check_1,R.id.widget_check_2,R.id.widget_check_3,R.id.widget_check_4};
    private static final int[] TEXTS={R.id.widget_text_1,R.id.widget_text_2,R.id.widget_text_3,R.id.widget_text_4};
    private SabhaWidgetState() {}
    static SharedPreferences prefs(Context context){return context.getSharedPreferences(STORE,Context.MODE_PRIVATE);}
    static String today(){SimpleDateFormat format=new SimpleDateFormat("yyyy-MM-dd",Locale.US);
        format.setTimeZone(TimeZone.getTimeZone("Asia/Kolkata"));return format.format(new Date());}
    static JSONObject snapshot(Context context){try{return new JSONObject(prefs(context).getString("snapshot","{}"));}
        catch(JSONException ignored){return new JSONObject();}}
    static JSONArray pending(Context context){try{return new JSONArray(prefs(context).getString("pending","[]"));}
        catch(JSONException ignored){return new JSONArray();}}
    static void verify(JSONObject value) throws JSONException {
        if(value==null||value.toString().length()>150_000||value.getString("account").length()<8||
            !value.getString("day").matches("\\d{4}-\\d{2}-\\d{2}"))throw new JSONException("Invalid widget account/day");
        for(String type:new String[]{"todo","planner"}){
            JSONObject section=value.getJSONObject(type);JSONArray items=section.getJSONArray("items");
            if(!section.getString("day").matches("\\d{4}-\\d{2}-\\d{2}")||
                items.length()>(type.equals("todo")?4:3)||section.getString("label").length()>100||
                section.getString("error").length()>400)throw new JSONException("Invalid widget section");
            for(int i=0;i<items.length();i++){
                JSONObject row=items.getJSONObject(i);
                if(row.getString("id").length()<1||row.getString("id").length()>150||
                    row.getString("name").length()<1||row.getString("name").length()>500||
                    !(row.get("done") instanceof Boolean))throw new JSONException("Invalid widget row");
            }
        }
    }
    static synchronized boolean publish(Context context,JSONObject data) throws JSONException {
        verify(data);
        SharedPreferences settings=prefs(context);JSONObject old=snapshot(context);JSONArray queue=pending(context);
        if(queue.length()>0&&!old.optString("account").equals(data.getString("account")))return false;
        boolean saved=settings.edit().putString("snapshot",data.toString()).commit();
        if(saved)refresh(context);
        return saved;
    }
    /** Pure queue transformation. A second tap cancels a pending action. */
    static JSONArray nextPending(JSONObject current,JSONArray existing,String type,int index,long token) throws JSONException {
        if(!type.equals("todo")&&!type.equals("planner"))throw new JSONException("Unknown widget type");
        JSONObject section=current.getJSONObject(type);
        if(!section.getString("error").isEmpty())throw new JSONException("Original is unreadable");
        JSONObject row=section.getJSONArray("items").getJSONObject(index);
        String day=section.getString("day"),id=row.getString("id"),name=row.getString("name");
        JSONArray next=new JSONArray();boolean had=false;
        for(int i=0;i<existing.length();i++){
            JSONObject edit=existing.optJSONObject(i);if(edit==null)continue;
            if(edit.optString("type").equals(type)&&edit.optString("day").equals(day)&&edit.optString("id").equals(id)){
                had=true;continue;
            }
            next.put(edit);
        }
        if(!had)next.put(new JSONObject().put("token",token).put("account",current.getString("account"))
            .put("type",type).put("day",day).put("id",id).put("name",name)
            .put("expectedDone",row.getBoolean("done")).put("targetDone",!row.getBoolean("done")));
        return next;
    }
    static synchronized JSONArray queue(Context context,String type,int index){
        JSONArray existing=pending(context);
        JSONObject current=snapshot(context);if(!today().equals(current.optString("day")))return existing;
        try {
            SharedPreferences settings=prefs(context);
            long token=settings.getLong("nextToken",0)+1;
            JSONArray next=nextPending(current,existing,type,index,token);
            if(settings.edit().putString("pending",next.toString()).putLong("nextToken",token).commit()){
                refresh(context);return next;
            }
        }catch(JSONException | IndexOutOfBoundsException ignored){/* no optimistic update if the mirror is invalid */}
        return existing;
    }
    static synchronized boolean acknowledge(Context context,String account,long token){
        JSONObject state=snapshot(context);if(!state.optString("account").equals(account))return false;
        JSONArray all=pending(context),next=new JSONArray();boolean found=false;
        for(int i=0;i<all.length();i++){
            JSONObject edit=all.optJSONObject(i);if(edit==null)continue;
            if(edit.optLong("token",-1)==token && edit.optString("account").equals(account)){found=true;continue;}
            next.put(edit);
        }
        if(!found)return false;
        if(!prefs(context).edit().putString("pending",next.toString()).commit())return false;
        refresh(context);return true;
    }
    static void refresh(Context context){
        AppWidgetManager manager=AppWidgetManager.getInstance(context);
        update(context,manager,"todo",TodoWidgetProvider.class);
        update(context,manager,"planner",PlannerWidgetProvider.class);
    }
    private static void update(Context context,AppWidgetManager manager,String type,Class<?> provider){
        for(int id:manager.getAppWidgetIds(new ComponentName(context,provider)))
            manager.updateAppWidget(id,render(context,type,id));
    }
    static RemoteViews render(Context context,String type,int widgetId){
        RemoteViews view=new RemoteViews(context.getPackageName(),R.layout.sabha_widget_tasks);
        JSONObject state=snapshot(context),section=state.optJSONObject(type);
        String title=type.equals("todo")?"आज के कर्म · To-Do":"साप्ताहिक योजना · Planner";
        view.setTextViewText(R.id.widget_title,title);
        Intent open=new Intent(context,MainActivity.class).setAction(Intent.ACTION_MAIN)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK|Intent.FLAG_ACTIVITY_SINGLE_TOP);
        int flags=PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE;
        PendingIntent launch=PendingIntent.getActivity(context,widgetId+(type.equals("todo")?0:10000),open,flags);
        view.setOnClickPendingIntent(R.id.widget_title,launch);
        view.setOnClickPendingIntent(R.id.widget_footer,launch);
        JSONArray rows=section==null?null:section.optJSONArray("items"),edits=pending(context);
        boolean stale=!today().equals(state.optString("day"));
        String error=section==null?"Open Sabha to load original tasks":section.optString("error");
        String label=section==null?"Open Sabha to load original tasks":section.optString("label");
        view.setTextViewText(R.id.widget_subtitle,label);
        int count=(!stale&&error.isEmpty()&&rows!=null)?Math.min(rows.length(),type.equals("todo")?4:3):0;
        int queued=0;
        for(int i=0;i<4;i++){
            if(i>=count){view.setViewVisibility(ROWS[i],View.GONE);continue;}
            JSONObject row=rows.optJSONObject(i);if(row==null)continue;
            String name=row.optString("name"),id=row.optString("id"),day=section.optString("day");
            boolean checked=row.optBoolean("done",false),isPending=false;
            for(int j=0;j<edits.length();j++){
                JSONObject edit=edits.optJSONObject(j);
                if(edit!=null&&type.equals(edit.optString("type"))&&day.equals(edit.optString("day"))&&
                    id.equals(edit.optString("id"))){checked=edit.optBoolean("targetDone");isPending=true;break;}
            }
            if(isPending)queued++;
            view.setViewVisibility(ROWS[i],View.VISIBLE);
            view.setTextViewText(CHECKS[i],checked?"☑":"☐");
            view.setTextViewText(TEXTS[i],name+(isPending?" · pending":""));
            view.setContentDescription(ROWS[i],(checked?"Reopen ":"Complete ")+name+(isPending?", pending unlock":""));
            Intent click=new Intent(context,WidgetToggleReceiver.class).setAction(WidgetToggleReceiver.ACTION)
                .setData(Uri.parse("sabha-widget://toggle/"+type+"/"+widgetId+"/"+i))
                .putExtra("type",type).putExtra("index",i);
            PendingIntent toggle=PendingIntent.getBroadcast(context,0,click,flags);
            view.setOnClickPendingIntent(ROWS[i],toggle);
        }
        String foot=stale?"Open Sabha to refresh today's tasks":!error.isEmpty()?error:
            queued>0?"Pending · unlock and open Sabha Home":count==0?"No saved tasks today · open Sabha":
            section.optInt("total",count)>count?"More in Sabha · tap to queue a tick":"Tap a box · unlock Sabha to sync";
        view.setTextViewText(R.id.widget_footer,foot);
        return view;
    }
}
