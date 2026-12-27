// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest';
vi.mock('../src/shell/router', () => ({ navigate: vi.fn() }));
import { mountOriginal } from '../src/modules/original';

beforeEach(() => { document.body.innerHTML = '<div id="host"></div>'; });

it('keeps the same back-to-Sabha arrow in every original on website and APK', () => {
  for (const [file,route] of [['diary','kahaani'],['todo','karm'],['planner','yatra'],['kathaa','kathaa']] as const) {
    const host = document.getElementById('host')!;
    host.replaceChildren();
    mountOriginal(file,file,route)({host,store:{} as never});
    expect(host.querySelector('.original-back')?.getAttribute('href')).toBe('#/home');
    expect(host.querySelector('.original-back')?.getAttribute('aria-label')).toBe('Back to Sabha');
    expect(host.querySelector('.original-switch')).toBeNull();
  }
});

it('shows one larger New task control, without restoring the old navigation dock', () => {
  const host=document.getElementById('host')!;
  mountOriginal('todo','To-Do','karm')({host,store:{} as never});
  expect(host.querySelector('.original-back')).not.toBeNull();
  expect(host.querySelector('.original-switch')).toBeNull();
  expect(host.querySelector('.original-task-fab')?.textContent).toContain('New task');
});

it('back arrow lets the owner cancel while an unfinished editor is active', () => {
  const host=document.getElementById('host')!;
  mountOriginal('todo','To-Do','karm')({host,store:{} as never});
  const frame=host.querySelector('iframe')!;
  const input=frame.contentDocument!.createElement('textarea');
  frame.contentDocument!.body.append(input);input.focus();
  const confirm=vi.spyOn(window,'confirm').mockReturnValue(false);
  const click=new MouseEvent('click',{bubbles:true,cancelable:true});
  expect(host.querySelector('.original-back')!.dispatchEvent(click)).toBe(false);
  expect(confirm).toHaveBeenCalledOnce();
  confirm.mockRestore();
});
