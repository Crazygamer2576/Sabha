package app.sabha.personal;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;

/** Android launcher host; no app database access or QR/account bypass. */
public final class TodoWidgetProvider extends AppWidgetProvider {
    @Override public void onUpdate(Context context,AppWidgetManager manager,int[] ids){
        for(int id:ids)manager.updateAppWidget(id,SabhaWidgetState.render(context,"todo",id));
    }
}
