// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
vi.mock('../src/shell/router', () => ({ navigate: vi.fn() }));
import { navigate } from '../src/shell/router';
import { adjacentOriginal, swipeDirection, mountOriginalSwitch, mountHomeSwipe } from '../src/shell/original-switch';

function touch(target: Element, type: string, x: number, y: number): Event {
  const e = new Event(type, { bubbles: true, cancelable: true });
  const point = { identifier: 4, clientX: x, clientY: y };
  Object.defineProperty(e, 'touches', { value: type === 'touchend' ? [] : [point] });
  Object.defineProperty(e, 'changedTouches', { value: [point] });
  target.dispatchEvent(e);
  return e;
}

describe('Sabha horizontal app swipe', () => {
  it('moves among the four originals and returns Home at either end', () => {
    expect(adjacentOriginal('kahaani', -1)).toBe('home');
    expect(adjacentOriginal('kahaani', 1)).toBe('karm');
    expect(adjacentOriginal('karm', 1)).toBe('yatra');
    expect(adjacentOriginal('yatra', 1)).toBe('kathaa');
    expect(adjacentOriginal('kathaa', 1)).toBe('kathaa');
    expect(adjacentOriginal('home', -1)).toBe('home');
    expect(adjacentOriginal('home', 1)).toBe('kahaani');
  });
  it('accepts a horizontal swipe from the middle, but not taps or vertical scroll', () => {
    expect(swipeDirection(100, 4)).toBe(-1);
    expect(swipeDirection(-100, 4)).toBe(1);
    expect(swipeDirection(60, 1)).toBe(-1);
    expect(swipeDirection(54, 1)).toBe(null);
    expect(swipeDirection(100, 90)).toBe(null);
  });
  it('starts on Home, left ahead and right stays Home; ignores controls and vertical movement', () => {
    vi.mocked(navigate).mockClear();
    document.body.innerHTML = '<main id="home"><div class="free"></div><button>Action</button></main>';
    const host=document.getElementById('home')!;
    mountHomeSwipe(host);
    const free=host.querySelector('.free')!,button=host.querySelector('button')!;
    touch(free,'touchstart',180,200);touch(free,'touchend',70,204);
    expect(navigate).toHaveBeenCalledWith('kahaani');
    vi.mocked(navigate).mockClear();
    touch(free,'touchstart',70,200);touch(free,'touchend',180,204);
    touch(button,'touchstart',180,200);touch(button,'touchend',70,204);
    touch(free,'touchstart',180,200);touch(free,'touchend',70,320);
    expect(navigate).not.toHaveBeenCalled();
  });
  it('recognizes one short swipe but leaves vertical scroll and Home controls alone', () => {
    vi.mocked(navigate).mockClear();
    document.body.innerHTML='<main id="home"><div class="free"></div><button>Do not swipe</button></main>';
    const host=document.getElementById('home')!;
    mountHomeSwipe(host);
    const free=host.querySelector('.free')!,button=host.querySelector('button')!;
    touch(free,'touchstart',180,200);
    expect(touch(free,'touchmove',157,201).defaultPrevented).toBe(true);
    touch(free,'touchend',120,202);
    expect(navigate).toHaveBeenCalledTimes(1);
    vi.mocked(navigate).mockClear();
    touch(free,'touchstart',180,200);touch(free,'touchmove',176,228);
    touch(free,'touchend',90,230); // scrolling first must never turn into app navigation
    touch(button,'touchstart',180,200);touch(button,'touchend',90,201);
    expect(navigate).not.toHaveBeenCalled();
  });
  it('lets a Notes book-shaped button swipe, but not the Add book or editor buttons', () => {
    vi.mocked(navigate).mockClear();
    document.body.innerHTML='<div id="host"></div>';
    const host=document.getElementById('host')!;
    const frame=document.createElement('iframe');host.append(frame);
    mountOriginalSwitch(host,'kathaa',frame);frame.dispatchEvent(new Event('load'));
    const doc=frame.contentDocument!;
    doc.body.innerHTML='<button class="grantha"><span class="g-desc">Book cover</span></button><button class="grantha add">Add book</button><button>Page control</button>';
    const cover=doc.querySelector('.g-desc')!;
    touch(cover,'touchstart',120,200);touch(cover,'touchmove',145,201);touch(cover,'touchend',180,201);
    expect(navigate).toHaveBeenCalledWith('yatra');
    vi.mocked(navigate).mockClear();
    const add=doc.querySelector('.grantha.add')!,control=doc.querySelectorAll('button')[2]!;
    for(const element of [add,control]){touch(element,'touchstart',180,200);touch(element,'touchend',110,201);}
    expect(navigate).not.toHaveBeenCalled();
  });
  it('does not let a stale selection block navigation, but protects a new selection', () => {
    vi.mocked(navigate).mockClear();
    document.body.innerHTML='<main id="home"><div class="free"></div></main>';
    const host=document.getElementById('home')!;
    let selection='old text';
    const current=vi.spyOn(document,'getSelection').mockImplementation(()=>({toString:()=>selection}) as Selection);
    mountHomeSwipe(host);
    const free=host.querySelector('.free')!;
    touch(free,'touchstart',180,200);touch(free,'touchend',115,202);
    expect(navigate).toHaveBeenCalledWith('kahaani');
    vi.mocked(navigate).mockClear();
    touch(free,'touchstart',180,200);selection='new selection';touch(free,'touchend',115,202);
    expect(navigate).not.toHaveBeenCalled();
    current.mockRestore();
  });
  it('reserves To-Do inner tab swipes while preserving Sabha app swipes on its overview', () => {
    vi.mocked(navigate).mockClear();
    document.body.innerHTML='<div id="host"></div>';
    const host=document.getElementById('host')!;
    const frame=document.createElement('iframe');host.append(frame);
    let mode='overview';
    Object.defineProperty(frame,'contentWindow',{value:{todoNavigationMode:()=>mode}});
    mountOriginalSwitch(host,'karm',frame);frame.dispatchEvent(new Event('load'));
    const body=frame.contentDocument!.body;
    touch(body,'touchstart',180,100);touch(body,'touchend',100,102);
    expect(navigate).toHaveBeenCalledWith('yatra');
    vi.mocked(navigate).mockClear();
    mode='inside';
    touch(body,'touchstart',180,100);
    expect(touch(body,'touchmove',100,102).defaultPrevented).toBe(false);
    touch(body,'touchend',100,102);
    expect(navigate).not.toHaveBeenCalled();
    mode='overview';
    touch(body,'touchstart',180,100);touch(body,'touchend',100,102);
    expect(navigate).toHaveBeenCalledWith('yatra');
  });
  it('keeps a single visible New task control, opening the original task form', () => {
    document.body.innerHTML = '<div id="host"></div>';
    const host = document.getElementById('host')!;
    const iframe = document.createElement('iframe');
    const openAdd = vi.fn();
    Object.defineProperty(iframe, 'contentWindow', { value: { openAdd } });
    host.append(iframe);
    mountOriginalSwitch(host, 'karm', iframe);
    expect(host.querySelector('.original-switch')).toBeNull();
    expect(host.querySelectorAll('button')).toHaveLength(1);
    const add = host.querySelector<HTMLButtonElement>('.original-task-fab')!;
    expect(add.textContent).toContain('New task');
    expect(add.disabled).toBe(true);
    iframe.dispatchEvent(new Event('load'));
    expect(add.disabled).toBe(false);
    add.click();
    expect(openAdd).toHaveBeenCalledOnce();
    host.replaceChildren();
    mountOriginalSwitch(host, 'kahaani', iframe);
    expect(host.querySelector('button')).toBeNull();
  });
  it('recognizes touch in iframe content, never switches on task controls, and respects drafts', () => {
    vi.mocked(navigate).mockClear();
    document.body.innerHTML = '<div id="host"></div>';
    const host = document.getElementById('host')!;
    const frame = document.createElement('iframe');
    host.append(frame);
    mountOriginalSwitch(host, 'karm', frame);
    frame.dispatchEvent(new Event('load'));
    const doc = frame.contentDocument!;
    touch(doc.body,'touchstart',180,80);
    expect(touch(doc.body,'touchmove',75,82).defaultPrevented).toBe(true);
    touch(doc.body,'touchend',75,82);
    expect(navigate).toHaveBeenCalledWith('yatra');
    vi.mocked(navigate).mockClear();
    const task=doc.createElement('button');doc.body.append(task);
    touch(task,'touchstart',180,80);touch(task,'touchend',75,82);
    expect(navigate).not.toHaveBeenCalled();
    const editor=doc.createElement('textarea');doc.body.append(editor);editor.value='Unfinished draft';editor.focus();
    const confirm=vi.spyOn(window,'confirm').mockReturnValue(false);
    touch(doc.body,'touchstart',180,80);touch(doc.body,'touchend',75,82);
    expect(confirm).toHaveBeenCalledOnce();
    expect(navigate).not.toHaveBeenCalled();
    confirm.mockRestore();
  });
});
