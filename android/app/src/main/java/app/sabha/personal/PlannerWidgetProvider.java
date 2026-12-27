package app.sabha.personal;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;

/** Shows the original Planner's saved battles for today (next Monday on Sunday). */
public final class PlannerWidgetProvider extends AppWidgetProvider {
    @Override public void onUpdate(Context context,AppWidgetManager manager,int[] ids){
        for(int id:ids)manager.updateAppWidget(id,SabhaWidgetState.render(context,"planner",id));
    }
}
