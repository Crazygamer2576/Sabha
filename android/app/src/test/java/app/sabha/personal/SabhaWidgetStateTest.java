package app.sabha.personal;

import org.junit.Test;
import org.json.JSONArray;
import org.json.JSONObject;
import static org.junit.Assert.*;

/** Host-side queue/validation tests, not a launcher or real-phone test. */
public class SabhaWidgetStateTest {
    private JSONObject snapshot() throws Exception {
        return new JSONObject().put("account","account-original-123").put("day","2026-10-27")
            .put("todo",new JSONObject().put("day","2026-10-27").put("label","To-Do · today")
                .put("error","").put("items",new JSONArray().put(new JSONObject()
                    .put("id","owner-id").put("name","Actual original task").put("done",false))))
            .put("planner",new JSONObject().put("day","2026-10-27").put("label","Planner · today")
                .put("error","").put("items",new JSONArray().put(new JSONObject()
                    .put("id","tue-d1").put("name","Actual battle").put("done",true))));
    }
    @Test public void queueAndCancelTwoIndependentOriginalTicks() throws Exception {
        JSONObject state=snapshot();SabhaWidgetState.verify(state);
        JSONArray todo=SabhaWidgetState.nextPending(state,new JSONArray(),"todo",0,1);
        assertEquals(1,todo.length());assertTrue(todo.getJSONObject(0).getBoolean("targetDone"));
        assertFalse(todo.getJSONObject(0).getBoolean("expectedDone"));
        JSONArray both=SabhaWidgetState.nextPending(state,todo,"planner",0,2);
        assertEquals(2,both.length());assertFalse(both.getJSONObject(1).getBoolean("targetDone"));
        JSONArray onlyPlanner=SabhaWidgetState.nextPending(state,both,"todo",0,3);
        assertEquals(1,onlyPlanner.length());assertEquals("planner",onlyPlanner.getJSONObject(0).getString("type"));
        assertEquals(0,SabhaWidgetState.nextPending(state,onlyPlanner,"planner",0,4).length());
    }
    @Test public void invalidSnapshotCannotReplaceSavedWidgetData() throws Exception {
        JSONObject state=snapshot();state.getJSONObject("todo").getJSONArray("items")
            .getJSONObject(0).put("done","not a boolean");
        assertThrows(Exception.class,()->SabhaWidgetState.verify(state));
        assertThrows(Exception.class,()->SabhaWidgetState.nextPending(state,new JSONArray(),"other",0,9));
    }
}
