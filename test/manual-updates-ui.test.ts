// @vitest-environment jsdom
import { it, expect, vi } from 'vitest';
const { state, androidCheck, androidInstalled }=vi.hoisted(()=>({
  state:{platform:'android'},androidCheck:vi.fn(),androidInstalled:vi.fn(),
}));
vi.mock('@capacitor/core',()=>({
  Capacitor:{getPlatform:()=>state.platform},registerPlugin:()=>({check:androidCheck,installed:androidInstalled}),
}));
import {mountUpdateCheck} from '../src/native/updates';

it('one manual tap checks native Android, never claims an unpublished release is current',async()=>{
 document.body.replaceChildren();state.platform='android';delete window.sabhaUpdates;
 androidCheck.mockResolvedValue({website:'unavailable',nativeApp:'unavailable'});
 androidInstalled.mockResolvedValue({platform:'android',versionCode:5,versionName:'1.4-test'});
 mountUpdateCheck(document.body);
 await vi.waitFor(()=>expect(document.querySelector('.update-installed')?.textContent).toContain('1.4-test (build 5)'));
 expect(androidCheck).not.toHaveBeenCalled();
 (document.querySelector('[data-update-check]') as HTMLButtonElement).click();
 await vi.waitFor(()=>expect(androidCheck).toHaveBeenCalledTimes(1));
 await vi.waitFor(()=>expect(document.querySelector('.update-feedback')?.textContent).toContain('unpublished'));
 expect(document.querySelector('.update-feedback')?.textContent).toContain('installed app is unchanged');
});
it('Windows button stages only website and clearly discloses native installer disabled',async()=>{
 document.body.replaceChildren();state.platform='web';
 const check=vi.fn().mockResolvedValue({website:'ready',nativeApp:'disabled'});
 const installed=vi.fn().mockResolvedValue({platform:'windows',versionCode:1,versionName:'1.0.0',nativeUpdatesEnabled:false});
 window.sabhaUpdates={check,installed};mountUpdateCheck(document.body);
 await vi.waitFor(()=>expect(document.querySelector('.update-installed')?.textContent).toContain('1.0.0 (build 1)'));
 expect(document.querySelector('.update-installed')?.textContent).toContain('not enabled');
 (document.querySelector('[data-update-check]') as HTMLButtonElement).click();
 await vi.waitFor(()=>expect(check).toHaveBeenCalledTimes(1));
 await vi.waitFor(()=>expect(document.querySelector('.update-feedback')?.textContent).toContain('close and reopen'));
 expect(document.querySelector('.update-feedback')?.textContent).toContain('Windows native installers are not ready');
 delete window.sabhaUpdates;
});
it('older shells or invalid version responses do not pretend a current version is known',async()=>{
 document.body.replaceChildren();state.platform='android';delete window.sabhaUpdates;
 androidInstalled.mockRejectedValueOnce(new Error('Older installed APK has no installed method'));
 mountUpdateCheck(document.body,true);
 await vi.waitFor(()=>expect(document.querySelector('.update-installed')?.textContent).toContain('do not assume it is current'));
 document.body.replaceChildren();
 androidInstalled.mockResolvedValueOnce({platform:'android',versionCode:0,versionName:'forged'});
 mountUpdateCheck(document.body,true);
 await vi.waitFor(()=>expect(document.querySelector('.update-installed')?.textContent).toContain('do not assume it is current'));
});
it('locked shell can expose a compact native check without loading account data',async()=>{
 document.body.replaceChildren();state.platform='android';delete window.sabhaUpdates;
 androidCheck.mockReset().mockResolvedValue({website:'unavailable',nativeApp:'unavailable'});
 mountUpdateCheck(document.body,true);
 expect(document.querySelector('.ritual-update-check')).not.toBeNull();
 expect(document.querySelector('.sabha-update-check')).toBeNull();
 (document.querySelector('[data-update-check]') as HTMLButtonElement).click();
 await vi.waitFor(()=>expect(androidCheck).toHaveBeenCalledTimes(1));
});
it('browser page does not pretend to install native updates',()=>{
 document.body.replaceChildren();state.platform='web';delete window.sabhaUpdates;
 mountUpdateCheck(document.body);
 expect((document.querySelector('[data-update-check]') as HTMLButtonElement).disabled).toBe(true);
 expect(document.querySelector('.update-feedback')?.textContent).toContain('installed Android and Windows apps');
 expect(document.querySelector('.update-installed')?.textContent).toContain('cannot detect whether Sabha is installed');
});
