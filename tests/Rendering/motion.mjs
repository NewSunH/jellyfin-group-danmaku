// Exercise the shipped renderer using a stepped display clock and a video clock
// that updates only every 40 ms. Record its actual canvas draw positions.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import test from 'node:test';

const source = readFileSync(new URL('../../vendor/jellyfin-danmaku/ede.user.js', import.meta.url), 'utf8');

function player(dpr) {
    let now = 1000;
    let nextFrame = 0;
    let draws = [];
    const frames = new Map();
    const noop = () => {};
    const context = {
        measureText: () => ({width: 100}), clearRect: noop, scale: noop, strokeText: noop, fillText: noop,
        drawImage(sprite, x, y) { draws.push({x, y}); }
    };
    function box() {
        return {style: {}, offsetWidth: 800, offsetHeight: 300, isConnected: true, append: noop,
            appendChild: noop, remove: noop, removeChild: noop, setAttribute: noop, getContext: () => context};
    }
    const document = Object.assign(new EventTarget(), {body: box(), createElement: box, hidden: false,
        getElementsByTagName: () => [box()], timeline: {get currentTime() { return now; }}});
    const performance = {now: () => now};
    const window = {document, performance, devicePixelRatio: dpr, getComputedStyle: () => ({
        getPropertyValue: () => '16px'
    }), requestAnimationFrame(callback) { frames.set(++nextFrame, callback); return nextFrame; },
    cancelAnimationFrame(id) { frames.delete(id); }};
    runInNewContext(source, {window, document, performance, AbortController, setTimeout, clearTimeout,
        ResizeObserver: class {observe() {} disconnect() {}}, localStorage: {getItem: () => null}});
    const video = Object.assign(new EventTarget(), {currentTime: 1.04, playbackRate: 1, paused: false,
        seeking: false, ended: false, readyState: 4, closest: () => document.body,
        getBoundingClientRect: () => ({top: 0, left: 0, width: 800, height: 450})});
    window.JellyfinDanmakuRenderer.draw(video, [{p: '1,1,16777215,user', m: 'Caption', cid: '1'}],
        {fontSize: 22, fontFamily: 'sans-serif', fontOptions: '', speed: 200, opacity: 1,
            heightRatio: 0.65, curEpOffset: 0});

    return {video, clear: window.JellyfinDanmakuRenderer.clear,
        frame(elapsed, mediaTime = video.currentTime) {
            now += elapsed;
            video.currentTime = mediaTime;
            draws = [];
            const batch = [...frames.values()];
            frames.clear();
            for (const callback of batch) callback(now);
            return draws[0];
        }
    };
}

test('rolling comments move on 120 Hz frames between video clock updates', () => {
    const p = player(2);
    const positions = [];
    for (let i = 0; i < 96; i++) {
        const elapsed = i / 120;
        const sample = p.frame(1000 / 120, 1.04 + Math.floor(elapsed / 0.04) * 0.04);
        assert.ok(sample);
        assert.ok(Number.isInteger(sample.x) && Number.isInteger(sample.y), 'drawImage must use device pixels');
        positions.push(sample.x);
    }
    const steps = positions.slice(1).map((x, i) => positions[i] - x);
    assert.ok(steps.every(dx => dx > 0 && dx <= 8), 'smooth progress without repeated positions or 40 ms jumps');
    assert.ok(positions.some(x => x % 2 !== 0), 'DPR 2 supports half-CSS-pixel positions');
    p.clear();
});

test('pause, buffering, playback rate and seeking respect the media timeline', () => {
    const p = player(1.5);
    const {video} = p;
    const signal = name => video.dispatchEvent(new Event(name));
    p.frame(8);
    video.paused = true;
    signal('pause');
    assert.equal(p.frame(500), undefined);
    video.paused = false;
    signal('playing');
    const resumed = p.frame(8).x;
    const advanced = p.frame(40, 1.08).x;
    const delta1 = resumed - advanced;
    assert.ok(delta1 > 0);
    signal('waiting');
    assert.equal(p.frame(600), undefined);
    signal('playing');
    assert.ok(Math.abs(p.frame(8).x - advanced) < 8, 'buffering time must not advance the scroll');
    video.playbackRate = 2;
    signal('ratechange');
    const before2x = p.frame(8, 1.096).x;
    const delta2 = before2x - p.frame(40, 1.176).x;
    assert.ok(delta2 > delta1 * 1.5 && delta2 < delta1 * 2.7, '2× speed must be applied once');
    video.seeking = true;
    video.currentTime = 0.1;
    signal('seeking');
    video.seeking = false;
    signal('seeked');
    assert.equal(p.frame(8), undefined, 'seeking before the comment clears it');
    const again = p.frame(8, 1.04);
    assert.ok(again && again.x > before2x, 'the comment re-enters from the right after a backward seek');
    p.clear();
});

test('a stalled media clock cannot send a comment across the screen', () => {
    const p = player(2);
    const start = p.frame(8).x;
    // Browser did not emit waiting. Keep producing animation frames for one second.
    const xs = Array.from({length: 125}, () => p.frame(8).x);
    assert.ok(start - xs.at(-1) < 90, 'predictions stay within 200 ms of media time');
    assert.equal(xs.at(-1), xs.at(-10), 'scrolling eventually holds its position');
    p.clear();
});
