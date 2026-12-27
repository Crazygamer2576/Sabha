import { expect,it,vi } from 'vitest';
const state=vi.hoisted(()=>({queryError:false,events:[] as {kind:string;ist_day:string;recorded_at:string}[],rpcCalls:0}));
vi.mock('@supabase/supabase-js',()=>({createClient:()=>({
  from:()=>({select:()=>({gte:()=>({lte:async()=>state.queryError
    ?{data:null,error:{message:'Receipt fetch unavailable'}}
    :{data:state.events,error:null}})})}),
  rpc:async (_name:string,args:{p_kind:string})=>{
    state.rpcCalls++;
    return {data:{kind:args.p_kind,ist_day:new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'}),recorded_at:new Date().toISOString()},error:null};
  },
})}));
it('does not claim a server-accepted QR was unsaved when the receipt fetch fails',async()=>{
  vi.stubEnv('VITE_SUPABASE_URL','https://testproject.supabase.co');
  vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY','sb_publishable_test_browser');
  vi.resetModules();
  state.events=[];state.queryError=true;state.rpcCalls=0;
  try{
    const {recordRitual,refreshRitualRecords,ritualToday,RitualReceiptPendingError}=await import('../src/ritual/service');
    await expect(recordRitual('morning')).rejects.toBeInstanceOf(RitualReceiptPendingError);
    expect(state.rpcCalls).toBe(1);
    expect(ritualToday('morning')).toBeUndefined();
    state.queryError=false;
    state.events=[{kind:'morning',ist_day:new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'}),recorded_at:new Date().toISOString()}];
    await refreshRitualRecords();
    expect(ritualToday('morning')).toBeTruthy();
    expect(state.rpcCalls).toBe(1); // Retry fetched; it never recorded a second QR.
  }finally{vi.unstubAllEnvs();}
});
