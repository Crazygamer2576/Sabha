// @vitest-environment jsdom
import { describe,it,expect,vi } from 'vitest';
const { getStatus,listApps,configure,disableNow,openAccessibilitySettings }=vi.hoisted(()=>({
  getStatus:vi.fn(),listApps:vi.fn(),configure:vi.fn(),disableNow:vi.fn(),openAccessibilitySettings:vi.fn(),
}));
vi.mock('@capacitor/core',()=>({
  Capacitor:{getPlatform:()=> 'android'},
  registerPlugin:()=>({getStatus,listApps,configure,disableNow,openAccessibilitySettings}),
}));
import { mountAndroidFocus } from '../src/native/android-focus';

describe('Android-only shell controls',()=>{
 it('starts off; requires explicit chosen app, time and save; leaves originals untouched',async()=>{
  document.body.replaceChildren();
  getStatus.mockResolvedValue({enabled:false,serviceEnabled:false,safetyReady:true,startMinute:1290,endMinute:330,packages:[]});
  listApps.mockResolvedValue({apps:[{label:'Example social',packageName:'com.example.social'}]});
  configure.mockResolvedValue({enabled:true,serviceEnabled:false,safetyReady:true,startMinute:1290,endMinute:330,packages:['com.example.social']});
  mountAndroidFocus(document.body);
  await vi.waitFor(()=>expect(document.querySelectorAll('.focus-apps label')).toHaveLength(1));
  expect(configure).not.toHaveBeenCalled();
  const section=document.querySelector('.android-focus')!;
  (section.querySelector('[data-focus="enabled"]') as HTMLInputElement).click();
  (section.querySelector('.focus-apps input') as HTMLInputElement).click();
  (section.querySelector('[data-focus="save"]') as HTMLButtonElement).click();
  await vi.waitFor(()=>expect(configure).toHaveBeenCalledWith({
    enabled:true,startMinute:1290,endMinute:330,packages:['com.example.social'],
  }));
  await vi.waitFor(()=>expect(section.querySelector('.focus-feedback')?.textContent).toContain('not active yet'));
  expect(section.textContent).toContain('features inside a selected third-party app may still be interrupted');
  document.body.replaceChildren();
 });
 it('keeps a one-tap OFF switch available even if app discovery or hours fail',async()=>{
  document.body.replaceChildren();vi.clearAllMocks();
  getStatus.mockRejectedValue(new Error('status unavailable'));
  listApps.mockRejectedValue(new Error('app list unavailable'));
  disableNow.mockResolvedValue({enabled:false});
  mountAndroidFocus(document.body);
  await vi.waitFor(()=>expect((document.querySelector('[data-focus="save"]') as HTMLButtonElement).disabled).toBe(true));
  (document.querySelector('[data-focus="start"]') as HTMLInputElement).value='';
  (document.querySelector('[data-focus="disable"]') as HTMLButtonElement).click();
  await vi.waitFor(()=>expect(disableNow).toHaveBeenCalledOnce());
  await vi.waitFor(()=>expect(document.querySelector('.focus-feedback')?.textContent).toContain('Focus is OFF'));
  expect((document.querySelector('[data-focus="save"]') as HTMLButtonElement).disabled).toBe(true);
  expect(configure).not.toHaveBeenCalled();
  document.body.replaceChildren();
 });
});
