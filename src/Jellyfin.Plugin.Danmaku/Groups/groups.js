// Private messages are posted to the selected Jellyfin item and media version on this origin.
;(() => {
    'use strict';
    if (window.__danmakuPrivateGroup) return;
    window.__danmakuPrivateGroup = true;

    const modes = ['all', 'internal', 'off'];
    const modeLabels = {all:'全部', internal:'仅站内', off:'关闭'};
    const palette = [['#ffffff','白色'],['#ff5252','红色'],['#ffd166','黄色'],['#73c7ff','蓝色'],
        ['#81dfae','绿色'],['#ffa6c9','粉色'],['#c8afff','紫色']];
    const placements = [['scroll','滚动'],['top','置顶'],['bottom','置底']];
    const sourceLabels = {
        matched:'已自动匹配', manual:'管理员指定', personal:'我的选择', unmatched:'没有匹配的弹幕源',
        ambiguous:'有多个候选，待管理员指定', unconfigured:'尚未配置外部弹幕源',
        empty:'已找到来源，该集暂无弹幕', unavailable:'外部弹幕暂时不可用', disabled:'站外弹幕已关闭', xml:'本地 XML'
    };
    let state;
    let controls;
    let controlScope;
    const activeVideoView = '[data-type="video-osd"]:not(.hide):not([hidden])';
    const controlObserver = new MutationObserver(() => syncControls());
    let panel;
    let groupLayer;
    let externalVideo;
    let geometry;
    const rows = new Map();
    const overlay = window.JellyfinDanmakuRenderer;

    function video() {
        return document.querySelector('video.htmlvideoplayer') || document.querySelector('video');
    }
    function position(context, player) {
        return Math.max(0, Math.round(player.currentTime * 1000 + context.offset));
    }
    function clock(ms) {
        const seconds = Math.floor(ms / 1000);
        return [Math.floor(seconds/3600), Math.floor(seconds/60)%60, seconds%60]
            .slice(seconds < 3600 ? 1 : 0).map((v,i) => i ? String(v).padStart(2,'0') : String(v)).join(':');
    }
    function userKey() {
        return 'danmaku.v2.' + (window.ApiClient?.getCurrentUserId?.() || '') + '.';
    }
    // Only these local display preferences may cross an account/device via a backup.
    // The first value is also the original userscript's localStorage key.
    const displayFields = {
        mode: ['displayMode', 'all'],
        opacity: ['danmakuopacity', 0.85, 0.1, 1],
        fontSize: ['danmakusize', 22, 12, 48],
        speed: ['danmakuspeed', 200, 50, 600],
        heightRatio: ['danmakuheight', 0.65, 0.15, 1],
        fontFamily: ['danmakuFontFamily', 'system-ui, sans-serif'],
        fontOptions: ['danmakuFontOptions', ''],
        chConvert: ['chConvert', 0, 0, 2],
        danmakuDensityLimit: ['danmakuDensityLimit', 0, 0, 3],
        useAnitOverlap: ['useAnitOverlap', 0, 0, 1],
        mergeSimilar: ['danmakuMergeSimilar', 0, 0, 1],
        mergeThreshold: ['danmakuMergeThreshold', 85, 50, 100],
        stripLikeSuffix: ['danmakuStripLikeSuffix', 1, 0, 1],
        blockKeywords: ['danmakuBlockKeywords', ''],
        blockUsers: ['danmakuBlockUsers', ''],
        blockColors: ['danmakuBlockColors', ''],
        blockEnableKeywords: ['danmakuBlockEnableKeywords', 1, 0, 1],
        blockEnableUsers: ['danmakuBlockEnableUsers', 1, 0, 1],
        blockEnableColors: ['danmakuBlockEnableColors', 0, 0, 1],
        danmakuFilter: ['danmakuFilter', 0, 0, 15],
        danmakuModeFilter: ['danmakuModeFilter', 0, 0, 7]
    };
    function preferenceValue(key, value) {
        const [,fallback,min,max] = displayFields[key];
        if (key==='mode') return modes.includes(value) ? value : undefined;
        if (typeof fallback==='string') return typeof value==='string' ? value : undefined;
        const n = typeof value==='number' || (typeof value==='string' && value.trim()!=='') ? Number(value) : NaN;
        if (!Number.isFinite(n)) return undefined;
        return Math.min(max,Math.max(min,key==='heightRatio' || key==='opacity' ? n : Math.round(n)));
    }
    function readPreferences(item) {
        const prefs = {};
        const prefix = userKey();
        for (const [key,[storage,fallback]] of Object.entries(displayFields)) {
            let raw = localStorage.getItem(prefix+storage) ?? localStorage.getItem(storage);
            if (!raw && key==='mode' && localStorage.getItem('danmakuSwitch')==='0') raw='off';
            prefs[key] = preferenceValue(key,raw) ?? fallback;
        }
        const offset = Number(localStorage.getItem(prefix+'offset.'+item));
        prefs.curEpOffset = Number.isFinite(offset) ? Math.min(600,Math.max(-600,offset)) : 0;
        return prefs;
    }
    function settingsBackup(prefs) {
        const settings = {};
        for (const [key,[storage]] of Object.entries(displayFields)) settings[storage] = prefs[key];
        return JSON.stringify({version:3,app:'jellyfin-danmaku',settings},null,2);
    }
    function importBackup(raw,prefs) {
        const parsed = JSON.parse(raw), data = parsed?.settings ?? parsed;
        if (!data || typeof data!=='object' || Array.isArray(data)) throw Error('Invalid settings');
        const prefix = userKey();
        let count = 0;
        for (const [key,[storage]] of Object.entries(displayFields)) {
            let value;
            if (Object.hasOwn(data,storage)) value = data[storage];
            else if (Object.hasOwn(data,key)) value = data[key]; // Standalone userscript shield rules.
            else if (key==='mode' && [0,1,'0','1'].includes(data.danmakuSwitch)) value = Number(data.danmakuSwitch) ? 'all' : 'off';
            const normalized = preferenceValue(key,value);
            if (normalized===undefined) continue;
            localStorage.setItem(prefix+storage,String(normalized));
            prefs[key] = normalized;
            ++count;
        }
        return count;
    }
    function displayMode(ctx) {
        if (!ctx.policy || ctx.policy === 'off' || ctx.prefs.mode === 'off') return 'off';
        return ctx.policy === 'internal' || ctx.prefs.mode === 'internal' ? 'internal' : 'all';
    }
    function endpoint(path, params) {
        const api = window.ApiClient;
        if (!api?.accessToken()) throw Error('Login required');
        const url = new URL(api.getUrl(path), location.href);
        if (url.origin !== location.origin) throw Error('Unexpected Jellyfin origin');
        if (params) url.search = new URLSearchParams(params);
        return {url, token:api.accessToken()};
    }
    async function request(path, {params, signal, body, xml, method=body?'POST':'GET'}={}) {
        const {url,token} = endpoint(path,params);
        const headers = {Authorization:'MediaBrowser Token="' + token + '"'};
        if (body) headers['Content-Type']='application/json';
        const response = await fetch(url, {method, signal, headers,
            credentials:'same-origin', redirect:'error', cache:'no-store', body:body ? JSON.stringify(body) : undefined});
        if (!response.ok) throw Object.assign(Error('Danmaku request failed'), {status:response.status});
        if (response.status===204) return;
        return xml ? response.text() : response.json();
    }
    async function groupPreference(enabled, signal) {
        const path='Danmaku/Group/Preference';
        if (enabled===undefined) {
            const result=await request(path,{signal});
            if (typeof result?.enabled!=='boolean') throw Error('Invalid account preference');
            return result.enabled;
        }
        await request(path,{method:'PUT',body:{enabled},signal});
        window.dispatchEvent(new Event('danmaku-group-preference-changed'));
        return enabled;
    }
    function groupRequest(ctx,body,signal) {
        return request('Danmaku/Group/Items/'+ctx.item+'/Comments', {params:{mediaSourceId:ctx.source},body,signal});
    }
    function commentKey(comment) {
        const mine = comment.isMine && comment.requestId;
        const id = mine ? comment.requestId : comment.id;
        return (mine ? 'mine:' : 'id:') + String(id).replace(/-/g,'').toLowerCase();
    }
    function matchingDraft(ctx, body) {
        return ctx.draft.text.trim()===body.text && ctx.draft.color===body.color && ctx.draft.mode===body.mode;
    }
    function confirmPost(ctx, comment) {
        const post = ctx.pending;
        if (!post || post.key!==commentKey(comment)) return;
        ctx.pending = undefined;
        post.operation?.abort();
        if (!matchingDraft(ctx,post.body)) return;
        ctx.draft.text = '';
        ctx.feedback = '已发送到 '+clock(comment.positionMs);
        if (panel===post.dialog && panel.open) panel.close();
    }
    function mergeComments(ctx, snapshot) {
        // A GET may have taken its snapshot before the POST, or return the saved
        // row before the POST responds. Both forms of our row share one key.
        const merged = new Map(snapshot.map(c=>[commentKey(c),c]));
        for (const [key,local] of ctx.ownPosts) {
            const saved = merged.get(key);
            if (saved) {
                const confirmed = {...saved,localEcho:true};
                ctx.ownPosts.set(key,confirmed);
                merged.set(key,confirmed);
                confirmPost(ctx,confirmed);
            } else merged.set(key,local);
        }
        ctx.comments = [...merged.values()].sort((a,b)=>a.positionMs-b.positionMs);
    }
    function rememberPost(ctx, comment) {
        const key = commentKey(comment);
        ctx.ownPosts.set(key,comment);
        ctx.comments = ctx.comments.filter(c=>commentKey(c)!==key);
        ctx.comments.push(comment);
        ctx.comments.sort((a,b)=>a.positionMs-b.positionMs);
    }
    function revokeGroup(ctx) {
        ctx.groupRequest?.abort();
        ctx.groupRequest=undefined;
        ctx.groupLoading=false;
        ctx.pending?.operation?.abort();
        ctx.pending = undefined;
        ctx.member = false;
        ctx.groupError = false;
        ctx.comments = [];
        ctx.ownPosts.clear();
        ctx.feedback = '';
        clearGroup();
    }
    function denied(status) { return status===401 || status===403 || status===404; }

    function clearGroup() {
        for (const row of rows.values()) row.effect?.cancel();
        rows.clear();
        groupLayer?.remove();
        groupLayer = geometry = undefined;
    }
    function releaseGraphics() {
        overlay.clear();
        externalVideo = undefined;
        clearGroup();
    }
    function removeControls() {
        controlObserver.disconnect();
        controlScope = undefined;
        panel?.close();
        panel?.remove();
        controls?.remove();
        panel = controls = undefined;
    }
    function endPlayback() {
        clearTimeout(state?.policyRetry);
        clearTimeout(state?.sourceRetry);
        state?.preferenceRead?.abort();
        state?.lifetime.abort();
        state?.groupRequest?.abort();
        state?.sourceRequest?.abort();
        state?.pending?.operation?.abort();
        state = undefined;
        releaseGraphics();
        removeControls();
    }
    function active(ctx) { return state === ctx && !ctx.lifetime.signal.aborted; }

    function applyGroupPreference(ctx, enabled) {
        if (ctx.groupEnabled===enabled) return;
        ctx.groupEnabled=enabled;
        if (enabled!==true) revokeGroup(ctx);
        else if (displayMode(ctx)!=='off') loadGroup(ctx);
    }
    async function readGroupPreference(ctx) {
        if (!active(ctx) || ctx.savingPreference || !ctx.policy || ctx.policy==='off') return;
        ctx.preferenceRead?.abort();
        const read=ctx.preferenceRead=new AbortController();
        try {
            const enabled=await groupPreference(undefined,read.signal);
            if (!active(ctx) || read.signal.aborted) return;
            ctx.preferenceMessage='';
            applyGroupPreference(ctx,enabled);
        } catch {
            if (!active(ctx) || read.signal.aborted) return;
            applyGroupPreference(ctx,undefined);
            ctx.preferenceMessage='暂时无法读取账号设置。';
        } finally {
            if (ctx.preferenceRead===read) ctx.preferenceRead=undefined;
        }
        updatePanel();
    }
    async function saveGroupPreference(ctx, enabled) {
        if (!active(ctx) || ctx.savingPreference || ctx.groupEnabled===undefined) return;
        ctx.preferenceRead?.abort();
        ctx.savingPreference=true;
        ctx.preferenceMessage='';
        updatePanel();
        try {
            await groupPreference(enabled);
            if (active(ctx)) applyGroupPreference(ctx,enabled);
        } catch {
            if (active(ctx)) {
                // The server may have saved the choice before the response was lost.
                ctx.savingPreference=false;
                await readGroupPreference(ctx);
                if (active(ctx) && ctx.groupEnabled!==enabled) ctx.preferenceMessage='保存未确认，请重试。';
            }
        } finally {
            ctx.savingPreference=false;
            if (active(ctx)) updatePanel();
        }
    }
    async function readPolicy(ctx) {
        if (ctx.policyPending) return;
        clearTimeout(ctx.policyRetry);
        ctx.policyPending = true;
        ctx.lastPolicyAt = Date.now();
        try {
            const result = await request('Danmaku/Settings', {signal:ctx.lifetime.signal});
            if (!active(ctx)) return;
            ctx.retryDelay = 0;
            const next = modes.includes(result.mode) ? result.mode : 'off';
            if (next !== ctx.policy) {
                ctx.policy = next;
                applyMode(ctx,true);
            }
            if (next!=='off') readGroupPreference(ctx);
            if (displayMode(ctx)==='all' && ctx.bindingTag) checkSourceBinding(ctx);
        } catch (error) {
            if (active(ctx)) {
                if (ctx.policy !== undefined) {
                    ctx.policy = undefined;
                    applyMode(ctx,true);
                }
                if (!error.status || error.status === 408 || error.status === 429 || error.status >= 500) {
                    // A paused player may send no further progress reports.
                    ctx.retryDelay = Math.min(30000, (ctx.retryDelay || 500) * 2);
                    ctx.policyRetry = setTimeout(() => readPolicy(ctx), ctx.retryDelay);
                }
            }
        } finally {
            ctx.policyPending = false;
        }
    }
    async function loadGroup(ctx) {
        if (ctx.groupEnabled!==true || displayMode(ctx)==='off') return;
        const operation = ctx.groupRequest = new AbortController();
        ctx.groupLoading = true;
        ctx.lastGroupAt = Date.now();
        try {
            const comments = await groupRequest(ctx,null,operation.signal);
            if (!active(ctx) || operation.signal.aborted) return;
            mergeComments(ctx,comments);
            ctx.member = true;
            ctx.groupError = false;
        } catch (err) {
            if (!active(ctx) || operation.signal.aborted) return;
            if (denied(err.status)) {
                revokeGroup(ctx);
                if (err.status===403) readGroupPreference(ctx);
            }
            else {
                ctx.member ??= false;
                ctx.groupError = true;
            }
        } finally {
            if (ctx.groupRequest === operation) ctx.groupLoading = false;
        }
        refresh();
        updatePanel();
    }
    async function loadSource(ctx, retry=false) {
        const operation = ctx.sourceRequest = new AbortController();
        if (!retry) ctx.sourceState='loading';
        try {
            const data = await request('Danmaku/Sources/Items/'+ctx.item+'/Comments', {
                params:{chConvert:ctx.prefs.chConvert}, signal:operation.signal
            });
            if (!active(ctx) || operation.signal.aborted) return;
            let comments = Array.isArray(data.comments) ? data.comments : [];
            let status = data.status;
            if (!comments.length && data.binding==='auto' && ['unconfigured','unmatched','ambiguous','empty'].includes(status)) {
                // Local XML is an optional existing plug-in. Manual bindings and provider errors are authoritative.
                try {
                    const text = await request('api/danmu/'+ctx.item+'/raw', {signal:operation.signal,xml:true});
                    const xml = new DOMParser().parseFromString(text,'text/xml');
                    comments = Array.from(xml.getElementsByTagName('d'), d => {
                        const [time,mode,,color,,,sender,id] = (d.getAttribute('p') || '').split(',');
                        return {p:[time,mode,color,sender||''].join(','),cid:id,m:d.textContent};
                    });
                    if (comments.length) status='xml';
                } catch { /* Missing sidecar or optional XML plug-in. */ }
            }
            if (!active(ctx) || operation.signal.aborted) return;
            if (!retry && data.retryAfterSeconds > 0) {
                ctx.sourceRetry = setTimeout(() => {
                    if (active(ctx) && !operation.signal.aborted && displayMode(ctx)==='all') loadSource(ctx,true);
                }, (data.retryAfterSeconds + 1) * 1000);
            }
            if (retry && status==='unavailable' && ctx.external.length && ctx.bindingTag===data.bindingTag) return;
            if (retry) overlay.clear();
            ctx.external = comments;
            ctx.sourceState = status;
            ctx.bindingTag = data.bindingTag;
            ctx.sourceTitle = String(data.sourceTitle || '');
        } catch (error) {
            if (!active(ctx) || operation.signal.aborted) return;
            if (retry && ctx.external.length && !denied(error.status)) return;
            ctx.external = [];
            overlay.clear();
            ctx.sourceState='unavailable';
        }
        externalVideo = undefined;
        refresh();
        updatePanel();
    }
    function clearSource(ctx) {
        clearTimeout(ctx.sourceRetry);
        ctx.sourceRequest?.abort();
        ctx.sourceRequest=undefined;
        ctx.external=[];
        ctx.sourceState='';
        ctx.sourceTitle='';
        ctx.bindingTag=undefined;
    }
    async function checkSourceBinding(ctx) {
        const operation=ctx.sourceRequest;
        if (!operation || ctx.checkingBinding || ctx.sourceSave) return;
        ctx.checkingBinding=true;
        try {
            const saved=await request('Danmaku/Sources/Items/'+ctx.item+'/Preference',{signal:operation.signal});
            if (active(ctx) && ctx.sourceRequest===operation && !ctx.sourceSave && saved.bindingTag!==ctx.bindingTag) {
                reloadSource(ctx);
                panel?.querySelector('.dmk-source-choice[open]')?.dispatchEvent(new Event('toggle'));
            }
        } catch { /* The next playback progress check retries. */ }
        finally { ctx.checkingBinding=false; }
    }
    function reloadSource(ctx) {
        clearSource(ctx);
        overlay.clear();
        externalVideo=undefined;
        if (displayMode(ctx)==='all') loadSource(ctx);
        updatePanel();
    }
    function applyMode(ctx, reset=false) {
        const mode = displayMode(ctx);
        if (!ctx.policy || ctx.policy==='off') removeControls();
        if (reset || mode==='off') {
            ctx.groupRequest?.abort(); ctx.groupRequest=undefined;
            ctx.comments=[]; ctx.member=undefined; ctx.groupError=false;
        }
        if (reset || mode!=='all') clearSource(ctx);
        releaseGraphics();
        if (mode!=='off' && ctx.groupEnabled && !ctx.groupRequest) loadGroup(ctx);
        if (mode==='all' && !ctx.sourceRequest) loadSource(ctx);
        refresh();
        updatePanel();
    }
    function requestId() {
        // getRandomValues also works on plain HTTP inside a home network.
        const bytes = crypto.getRandomValues(new Uint8Array(16));
        bytes[6] = (bytes[6] & 15) | 64;
        bytes[8] = (bytes[8] & 63) | 128;
        const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
        return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
    }

    async function submitPost(ctx, dialog) {
        if (!active(ctx) || !ctx.member || displayMode(ctx)==='off' || ctx.pending?.operation || !ctx.draft.text.trim()) return;
        let post = ctx.pending;
        if (!post || !matchingDraft(ctx,post.body)) {
            const player = video();
            if (!player || player.ended || !Number.isFinite(player.currentTime) || player.readyState===0) {
                ctx.feedback = '正在等待播放器就绪，请稍后发送。';
                updatePanel();
                return;
            }
            // Sample once in the submit event, before network I/O. Retries reuse this entire body.
            const body = {positionMs:position(ctx,player), id:requestId(), text:ctx.draft.text.trim(),
                color:ctx.draft.color, mode:ctx.draft.mode};
            const echo = {...body,requestId:body.id,isMine:true,localEcho:true};
            post = ctx.pending = {body,key:commentKey(echo)};
            rememberPost(ctx,echo);
        }
        post.dialog = dialog;
        const operation = post.operation = new AbortController();
        const timeout = setTimeout(()=>operation.abort(),15000);
        ctx.feedback = '正在发送…';
        refresh();
        updatePanel();
        try {
            const saved = await groupRequest(ctx,post.body,operation.signal);
            if (!active(ctx) || ctx.pending!==post) return;
            const confirmed={...saved,requestId:post.body.id,isMine:true,localEcho:true};
            rememberPost(ctx,confirmed);
            confirmPost(ctx,confirmed);
        } catch (error) {
            if (!active(ctx) || ctx.pending!==post) return;
            if (denied(error.status)) {
                revokeGroup(ctx);
                if (error.status===403) readGroupPreference(ctx);
            }
            else if (error.status>=400 && error.status<500 && error.status!==408 && error.status!==429) {
                ctx.ownPosts.delete(post.key);
                ctx.comments = ctx.comments.filter(c=>commentKey(c)!==post.key);
                ctx.pending = undefined;
                ctx.feedback = '未能发送，请检查内容后重试。';
            } else {
                ctx.feedback = '发送结果尚未确认，可按原时间重试。';
                if (displayMode(ctx)!=='off') {
                    // The current GET may already hold a pre-send snapshot. Start
                    // a fresh read even while paused, with no future progress event.
                    ctx.groupRequest?.abort();
                    loadGroup(ctx);
                }
            }
        } finally {
            clearTimeout(timeout);
            post.operation = undefined;
            if (active(ctx)) { refresh(); updatePanel(); }
        }
    }

    function installStyle() {
        if (document.getElementById('danmakuPlayerStyle')) return;
        const style = document.createElement('style');
        style.id = 'danmakuPlayerStyle';
        style.textContent = `
#danmakuControl {display:inline-flex;align-items:center;justify-content:center;gap:.35em;border:0;color:inherit;background:transparent;cursor:pointer;font:inherit;font-size:clamp(.85rem,1.3vw,1.05rem);padding:.55em .7em;border-radius:.5em;white-space:nowrap;vertical-align:middle}
#danmakuControl:hover,#danmakuControl:focus-visible,#danmakuControl[aria-expanded=true]{background:rgba(255,255,255,.15)}
#danmakuControl::before{content:"";width:1.15em;height:.85em;border:1.5px solid currentColor;border-radius:.23em;background:linear-gradient(currentColor,currentColor) 25% 33% / 45% 1.5px no-repeat,linear-gradient(currentColor,currentColor) 74% 69% / 47% 1.5px no-repeat}
@media(max-width:50em){#danmakuControl{min-width:2.5rem;min-height:2.5rem;padding:.4em}#danmakuControl .dmk-control-label{display:none}}
#danmakuPanel{position:fixed;inset:auto;box-sizing:border-box;width:min(24.5rem,calc(100vw - 1.25rem));max-height:calc(100dvh - 1.25rem);margin:0;padding:0;border:1px solid #3d4757;border-radius:1.1rem;background:#18202c;color:#eff4fa;box-shadow:0 14px 50px #0009;color-scheme:dark;font:400 15px/1.45 system-ui,-apple-system,"Noto Sans CJK SC",sans-serif;overflow:auto;overscroll-behavior:contain}
#danmakuPanel::backdrop{background:rgba(6,10,18,.28)}
#danmakuPanel [hidden]{display:none!important}
#danmakuPanel *{box-sizing:border-box}
#danmakuPanel header{display:flex;align-items:center;justify-content:space-between;padding:1rem 1.05rem .55rem}
#danmakuPanel h2{margin:0;font-size:1.12rem;line-height:1.4;font-weight:650;color:inherit}
#danmakuPanel button,#danmakuPanel input,#danmakuPanel select,#danmakuPanel textarea{font:inherit}
#danmakuPanel button,#danmakuPanel summary{cursor:pointer}
#danmakuPanel button:focus-visible,#danmakuPanel input:focus-visible,#danmakuPanel textarea:focus-visible,#danmakuPanel select:focus-visible,#danmakuPanel summary:focus-visible{outline:2px solid #79dcfa;outline-offset:2px}
#danmakuPanel .dmk-close{width:2rem;height:2rem;display:grid;place-items:center;border:0;border-radius:50%;color:#bdcad8;background:#ffffff0d;font-size:1.35rem;line-height:1}
#danmakuPanel .dmk-body{padding:0 1.05rem 1rem}
#danmakuPanel .dmk-modes{display:flex;gap:.2rem;padding:.22rem;border-radius:.65rem;background:#0e151e}
#danmakuPanel .dmk-scope-label{margin-bottom:.35rem;color:#b8c4d4;font-size:.8rem}
#danmakuPanel .dmk-account-option{display:flex;align-items:center;gap:.45rem;margin:.85rem 0 0;cursor:pointer}
#danmakuPanel .dmk-account-option input{margin:0;accent-color:#85d8ef}
#danmakuPanel .dmk-account-option small{margin-left:auto;color:#acc0d3}
#danmakuPanel .dmk-account-status{color:#b8c4d4;font-size:.82rem}
#danmakuPanel .dmk-account-status button{margin-left:.5rem}
#danmakuPanel .dmk-source-choice fieldset{display:grid;gap:.45rem;border:0;padding:.5rem 0 0;margin:0;min-width:0}
#danmakuPanel .dmk-source-choice label{display:grid;gap:.2rem;color:#b8c4d4;font-size:.85rem}
#danmakuPanel .dmk-source-choice :is(input,select){width:100%;box-sizing:border-box;max-width:100%;min-height:2.2rem;background:#101721;color:inherit;border:1px solid #445364;border-radius:.4rem}
#danmakuPanel .dmk-source-actions{display:flex;flex-wrap:wrap;gap:.35rem}
#danmakuPanel .dmk-source-choice :is(button,output){font-size:.85rem}
#danmakuPanel .dmk-source-choice output{display:block;margin-top:.35rem;color:#b8c4d4}
#danmakuPanel .dmk-modes button{flex:1;background:transparent;color:#b8c4d4;border:0;border-radius:.45rem;min-height:2.2rem;padding:.2rem .35rem;font-size:.87rem;font-weight:550}
#danmakuPanel .dmk-modes button[aria-pressed=true]{background:#33465a;color:#d4f3ff}
#danmakuPanel .dmk-composer{margin:1.05rem 0 0}
#danmakuPanel .dmk-compose-label{display:flex;align-items:center;justify-content:space-between;margin-bottom:.4rem;font-size:.86rem;font-weight:600}
#danmakuPanel time{font-variant-numeric:tabular-nums;font-weight:450;color:#acc0d3}
#danmakuPanel .dmk-inputrow{display:flex;align-items:center;gap:.45rem;padding:.32rem .35rem .32rem .7rem;background:#101721;border:1px solid #445364;border-radius:.72rem}
#danmakuPanel .dmk-inputrow:focus-within{border-color:#79cde7}
#danmakuPanel .dmk-inputrow input{min-width:0;flex:1;outline:none;background:transparent;color:inherit;border:0;min-height:2rem;padding:0}
#danmakuPanel .dmk-inputrow input::placeholder{color:#98a8b8}
#danmakuPanel .dmk-send{border:0;border-radius:.46rem;background:#a9e5f7;color:#092734;padding:.4rem .8rem;font-weight:650}
#danmakuPanel .dmk-send:disabled{opacity:.45;cursor:default}
#danmakuPanel .dmk-formats{display:flex;align-items:center;justify-content:space-between;gap:.25rem .5rem;flex-wrap:wrap;margin-top:.5rem}
#danmakuPanel .dmk-formats fieldset{display:flex;align-items:center;flex-wrap:wrap;margin:0;padding:0;border:0;min-width:0}
#danmakuPanel .dmk-formats label{display:inline-flex;position:relative;align-items:center;justify-content:center;min-width:1.55rem;min-height:1.8rem;cursor:pointer}
#danmakuPanel .dmk-formats input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:inherit}
#danmakuPanel .dmk-formats input:focus-visible+span{outline:2px solid #79dcfa;outline-offset:2px}
#danmakuPanel .dmk-swatch{display:grid;place-items:center;border-radius:50%;width:1.05rem;height:1.05rem;background:var(--ink);color:#10202d;font: bold .8rem/1 system-ui}
#danmakuPanel .dmk-formats input:checked+.dmk-swatch::after{content:'✓'}
#danmakuPanel .dmk-custom-choice{display:inline-flex;align-items:center;gap:.27rem;padding:.12rem .35rem;border-radius:.3rem;color:#b8c4d4;font-size:.8rem}
#danmakuPanel .dmk-custom-choice::before{content:"";width:.9rem;height:.9rem;border:1px solid #ffffff70;border-radius:50%;background:conic-gradient(#ff5252,#ffd166,#81dfae,#73c7ff,#c8afff,#ff5252)}
#danmakuPanel .dmk-custom-choice[data-selected]{background:#33465a;color:#d4f3ff}
#danmakuPanel .dmk-custom-choice[data-selected]::before{background:var(--ink)}
#danmakuPanel .dmk-placement{padding:.16rem .4rem;border-radius:.3rem;color:#b8c4d4;font-size:.8rem}
#danmakuPanel .dmk-formats input:checked+.dmk-placement{background:#33465a;color:#d4f3ff}
#danmakuPanel .dmk-feedback:not(:empty),#danmakuPanel .dmk-source:not(:empty){margin:.55rem 0 0;color:#b4c1d0;font-size:.8rem;overflow-wrap:anywhere}
#danmakuPanel .dmk-feedback:empty,#danmakuPanel .dmk-source:empty{display:none}
#danmakuPanel details{border-top:1px solid #ffffff1a;margin-top:.9rem;padding-top:.7rem}
#danmakuPanel summary{font-size:.87rem;color:#d3deea;padding:.15rem 0}
#danmakuPanel .dmk-settings{display:grid;gap:.75rem;padding:.8rem 0 .15rem}
#danmakuPanel .dmk-field{display:grid;grid-template-columns:6.2rem minmax(0,1fr);align-items:center;gap:.5rem;color:#c3cfdd;font-size:.85rem}
#danmakuPanel .dmk-field :is(input,select,textarea){min-width:0;width:100%;accent-color:#85d8ef}
#danmakuPanel .dmk-field :is(input[type=number],input[type=text],select,textarea){background:#101721;color:inherit;border:1px solid #415265;border-radius:.4rem;padding:.32rem .42rem}
#danmakuPanel textarea{resize:vertical}
#danmakuPanel .dmk-settings details{margin-top:0}
#danmakuPanel .dmk-backup textarea{display:block;width:100%;margin:.55rem 0;padding:.45rem;color:inherit;background:#101721;border:1px solid #415265;border-radius:.45rem}
#danmakuPanel .dmk-backup button{margin-right:.45rem;padding:.35rem .7rem;color:#d4eff8;border:1px solid #486275;border-radius:.45rem;background:#263746}
#danmakuPanel .dmk-backup output{display:block;margin-top:.35rem;font-size:.8rem;color:#bccbdc}
#danmakuPanel .dmk-checks{display:flex;gap:.65rem;flex-wrap:wrap;font-size:.82rem;color:#c3cfdd}
#danmakuPanel .dmk-checks label{display:flex;align-items:center;gap:.24rem}
#danmakuPanel .dmk-checks input{accent-color:#85d8ef}
@media (max-width:500px){#danmakuPanel{width:calc(100vw - 1rem);border-radius:1rem}#danmakuPanel input[type=text]{font-size:16px}}
`;
        document.head.append(style);
    }
    function createControls() {
        installStyle();
        controls = document.createElement('button');
        controls.id='danmakuControl';
        controls.type='button';
        const label=document.createElement('span');
        label.className='dmk-control-label';
        label.textContent='弹幕';
        controls.append(label);
        controls.title='弹幕显示与发送';
        controls.setAttribute('aria-label','弹幕显示与发送');
        controls.setAttribute('aria-haspopup','dialog');
        controls.setAttribute('aria-expanded','false');
        controls.addEventListener('click',openPanel);
    }

    function syncControls(view) {
        if (!state?.policy || state.policy === 'off') return;
        view ??= controlScope?.isConnected && controlScope.matches(activeVideoView)
            ? controlScope : document.querySelector(activeVideoView);
        // Jellyfin caches old views. Watch the current toolbar for replacement,
        // and its page container for a new view, even while the video is paused.
        const scope = view || document.querySelector('.mainAnimatedPages') || document.body;
        if (controlScope !== scope) {
            controlObserver.disconnect();
            controlScope = scope;
            controlObserver.observe(scope, {childList:true, subtree:Boolean(view)});
            if (view?.parentElement) controlObserver.observe(view.parentElement, {childList:true});
        }
        const anchor = view?.querySelector('.videoOsdBottom .buttons > :is(.btnSubtitles, .btnAudio, .btnVideoOsdSettings)');
        if (!anchor) {
            controls?.remove();
            return;
        }
        if (!controls) createControls();
        if (anchor.previousElementSibling !== controls) {
            anchor.before(controls);
            placePanel();
        }
    }

    function openPanel() {
        if (panel?.open || !state?.policy || state.policy==='off') return;
        const ctx = state;
        const dialog = panel = document.createElement('dialog');
        dialog.id='danmakuPanel';
        dialog.setAttribute('aria-labelledby','dmk-title');
        dialog.innerHTML=`
<header><h2 id="dmk-title">弹幕</h2><button class="dmk-close" type="button" aria-label="关闭面板">×</button></header>
<div class="dmk-body">
    <div class="dmk-scope-label" id="dmk-scope">本设备显示范围</div>
    <div class="dmk-modes" role="group" aria-labelledby="dmk-scope"></div>
    <label class="dmk-account-option"><input type="checkbox" id="dmk-group-enabled" disabled>开启站内弹幕<small>随账号同步</small></label>
    <div class="dmk-account-status"><span role="status"></span><button type="button" hidden>重新读取</button></div>
    <form class="dmk-composer" hidden>
        <label class="dmk-compose-label" for="dmk-message"><span>发送站内弹幕</span><time></time></label>
        <div class="dmk-inputrow"><input id="dmk-message" type="text" autocomplete="off" maxlength="240" placeholder="在这一刻说点什么…" aria-label="群内弹幕内容"><button class="dmk-send" type="submit" disabled>发送</button></div>
        <div class="dmk-formats">
            <fieldset aria-label="文字颜色">${palette.map(([value,label])=>
                `<label title="${label}"><input type="radio" name="dmk-color" value="${value}" aria-label="${label}"><span class="dmk-swatch" style="--ink:${value}" aria-hidden="true"></span></label>`).join('')}
                <label title="自选文字颜色"><input type="color" name="dmk-custom-color" aria-label="自选文字颜色"><span class="dmk-custom-choice" aria-hidden="true">自选</span></label></fieldset>
            <fieldset aria-label="弹幕位置">${placements.map(([value,label])=>
                `<label><input type="radio" name="dmk-placement" value="${value}"><span class="dmk-placement">${label}</span></label>`).join('')}</fieldset>
        </div>
    </form>
    <p class="dmk-feedback" role="status" aria-live="polite"></p>
    <p class="dmk-source"></p>
    <details class="dmk-source-choice" data-external><summary>本集弹幕源</summary>
        <fieldset disabled>
            <label>来源<select class="dmk-kind"><option value="dandanplay">弹弹play 兼容服务</option><option value="bilibili">哔哩哔哩 CID</option></select></label>
            <label>节目编号或 CID<input class="dmk-episode-id" type="text" inputmode="numeric" pattern="[0-9]+"></label>
            <select class="dmk-candidates" aria-label="候选弹幕源" hidden></select>
            <div class="dmk-source-actions"><button type="button" data-source="candidates">查找候选</button>
                <button type="button" data-source="save">保存到我的账号</button><button type="button" data-source="clear">恢复自动匹配</button></div>
        </fieldset>
        <output aria-live="polite"></output>
    </details>
    <details class="dmk-appearance"><summary>外观与过滤</summary><div class="dmk-settings"></div></details>
</div>`;
        (document.fullscreenElement || document.body).append(dialog);
        dialog.querySelector('#dmk-group-enabled').addEventListener('change',e=>saveGroupPreference(ctx,e.target.checked));
        dialog.querySelector('.dmk-account-status button').addEventListener('click',()=>readGroupPreference(ctx));
        readGroupPreference(ctx);
        const choices=dialog.querySelector('.dmk-modes');
        for (const value of modes) {
            const choice=document.createElement('button');
            choice.type='button'; choice.dataset.mode=value; choice.textContent=modeLabels[value];
            choice.addEventListener('click',()=>{
                ctx.prefs.mode=value;
                localStorage.setItem(userKey()+'displayMode',value);
                applyMode(ctx);
            });
            choices.append(choice);
        }

        const form=dialog.querySelector('form');
        const input=form.querySelector('#dmk-message');
        const picker=form.elements['dmk-custom-color'];
        picker.value=ctx.draft.color;
        input.addEventListener('keydown',event=>{
            if (event.key==='Enter' && event.isComposing) event.preventDefault();
        });
        function updateDraft() {
            ctx.draft.text=input.value;
            ctx.draft.mode=form.elements['dmk-placement'].value;
            ctx.feedback='';
            updateComposer(ctx,form);
            dialog.querySelector('.dmk-feedback').textContent='';
        }
        form.addEventListener('input',event=>{
            if (event.target===picker) return; // The native dialog can still cancel a preview.
            if (event.target.name==='dmk-color') {
                ctx.draft.color=event.target.value;
                picker.value=ctx.draft.color;
            }
            updateDraft();
        });
        picker.addEventListener('change',()=>{
            ctx.draft.color=picker.value;
            updateDraft();
        });
        form.addEventListener('submit',event=>{
            event.preventDefault();
            submitPost(ctx,dialog);
        });
        setupAppearance(dialog,ctx);
        setupSourceChoice(dialog,ctx);
        dialog.querySelector('.dmk-close').addEventListener('click',()=>dialog.close());
        function onBackdrop(event) {
            if (event.target!==dialog) return false;
            const bounds=dialog.getBoundingClientRect();
            return event.clientX<bounds.left || event.clientX>bounds.right || event.clientY<bounds.top || event.clientY>bounds.bottom;
        }
        dialog.addEventListener('click',event=>{
            if (onBackdrop(event)) dialog.close();
        });
        // Jellyfin handles volume on document. Let the browser scroll the panel itself.
        dialog.addEventListener('wheel',event=>{
            if (!onBackdrop(event)) event.stopPropagation();
        },{passive:true});
        for (const type of ['keydown','keyup','keypress']) dialog.addEventListener(type,e=>e.stopPropagation());
        dialog.addEventListener('close',()=>{
            dialog.remove();
            if (panel!==dialog) return;
            panel=undefined;
            controls?.setAttribute('aria-expanded','false');
            if (controls?.isConnected && state===ctx) controls.focus({preventScroll:true});
        },{once:true});
        controls.setAttribute('aria-expanded','true');
        updatePanel();
        dialog.showModal();
        placePanel();
    }
    function placePanel() {
        if (!panel?.open || !controls) return;
        const rect=controls.getBoundingClientRect();
        const view=window.visualViewport;
        const width=view?.width || innerWidth;
        const height=view?.height || innerHeight;
        const bottomInset=innerHeight-height-(view?.offsetTop || 0);
        const left=width<500 ? 8 : Math.max(8,Math.min(rect.left,width-panel.offsetWidth-8));
        const bottom=Math.min(Math.max(8,height-rect.top+8),height*.28);
        panel.style.left=left+'px'; panel.style.bottom=(bottomInset+bottom)+'px';
        panel.style.maxHeight=Math.max(100,height-bottom-12)+'px';
    }
    function updateSendTime(ctx,form) {
        const player=video();
        const retry=ctx.pending && matchingDraft(ctx,ctx.pending.body);
        const ms=retry ? ctx.pending.body.positionMs : (player ? position(ctx,player) : NaN);
        const time=form.querySelector('time');
        const label=Number.isFinite(ms) ? clock(ms) : '';
        if (time.textContent!==label) time.textContent=label;
    }
    function updateComposer(ctx,form) {
        const input=form.querySelector('#dmk-message'), send=form.querySelector('.dmk-send');
        const busy=Boolean(ctx.pending?.operation);
        if (input.value!==ctx.draft.text) input.value=ctx.draft.text;
        input.readOnly=busy;
        const colors=form.elements['dmk-color'];
        for (const option of colors) option.checked=option.value===ctx.draft.color;
        const choice=form.querySelector('.dmk-custom-choice');
        choice.toggleAttribute('data-selected',!colors.value);
        choice.style.setProperty('--ink',ctx.draft.color);
        form.elements['dmk-placement'].value=ctx.draft.mode;
        for (const field of form.querySelectorAll('fieldset')) field.disabled=busy;
        send.disabled=busy || !ctx.draft.text.trim();
        send.textContent=busy ? '发送中' : ctx.pending && matchingDraft(ctx,ctx.pending.body) ? '重试' : '发送';
        updateSendTime(ctx,form);
    }
    function updatePanel() {
        if (!panel || !state) return;
        const ctx=state, mode=displayMode(ctx);
        const toggle=panel.querySelector('#dmk-group-enabled'), accountStatus=panel.querySelector('.dmk-account-status');
        toggle.disabled=ctx.savingPreference || ctx.groupEnabled===undefined;
        toggle.checked=ctx.groupEnabled===true;
        accountStatus.querySelector('span').textContent=ctx.savingPreference?'正在保存…':ctx.preferenceMessage || '';
        accountStatus.querySelector('button').hidden=ctx.groupEnabled!==undefined || !ctx.preferenceMessage;
        for (const option of panel.querySelectorAll('[data-mode]')) {
            option.hidden=option.dataset.mode==='all' && ctx.policy!=='all';
            option.setAttribute('aria-pressed',String(option.dataset.mode===mode));
        }
        const form=panel.querySelector('form');
        form.hidden=!ctx.member || mode==='off';
        if (!form.hidden) updateComposer(ctx,form);
        panel.querySelector('.dmk-appearance').hidden=mode==='off';
        if (mode!=='all') panel.querySelector('.dmk-source-choice').open=false;
        panel.querySelectorAll('[data-external]').forEach(el=>{el.hidden=mode!=='all';});
        const status=panel.querySelector('.dmk-feedback');
        if (mode!=='off' && ctx.groupEnabled && ctx.member===false) status.textContent=ctx.groupError?'暂时无法读取站内弹幕。':'无法访问此影片的站内弹幕。';
        else status.textContent=mode==='off' ? '' : ctx.feedback;
        const source=panel.querySelector('.dmk-source');
        const info=ctx.sourceState==='loading'?'正在匹配…':sourceLabels[ctx.sourceState] || '';
        const title=['matched','manual','personal'].includes(ctx.sourceState) ? ctx.sourceTitle : '';
        source.textContent=mode==='all' && info ? '站外弹幕 · '+info+(title?' · '+title:'') : '';
    }
    function setupSourceChoice(dialog,ctx) {
        const details=dialog.querySelector('.dmk-source-choice'), fields=details.querySelector('fieldset');
        const kind=fields.querySelector('.dmk-kind'), id=fields.querySelector('.dmk-episode-id');
        const candidates=fields.querySelector('.dmk-candidates'), status=details.querySelector('output');
        const path='Danmaku/Sources/Items/'+ctx.item+'/';
        const signal=ctx.lifetime.signal;
        let revision=0;
        const current=seq=>seq===revision && panel===dialog && active(ctx) && displayMode(ctx)==='all' && details.open;
        async function readChoice() {
            const seq=++revision;
            fields.disabled=true;
            candidates.hidden=true;
            status.textContent='正在读取…';
            try {
                // Reopening the editor must not read an older binding while a save is in flight.
                if (ctx.sourceSave) await ctx.sourceSave.catch(()=>{});
                if (!current(seq)) return;
                const saved=await request(path+'Preference',{signal});
                if (!current(seq)) return;
                kind.value=saved.kind;
                id.value=saved.episodeId ?? '';
                fields.disabled=saved.locked;
                status.textContent=saved.locked?'管理员已指定本集弹幕源。':saved.episodeId?'正在使用我的选择。':'正在使用自动匹配。';
            } catch {
                if (current(seq)) status.textContent='读取失败，请收起后重试。';
            }
        }
        details.addEventListener('toggle',()=>{
            if (details.open && displayMode(ctx)==='all') readChoice();
            else ++revision;
        });
        fields.querySelector('[data-source=candidates]').addEventListener('click',async ()=>{
            const seq=++revision;
            fields.disabled=true;
            candidates.hidden=true;
            status.textContent='正在查找…';
            try {
                const result=await request(path+'Candidates',{signal});
                if (!current(seq)) return;
                candidates.replaceChildren(new Option('选择候选弹幕源',''));
                for (const row of result.candidates)
                    candidates.add(new Option([row.title,row.episodeTitle,row.episodeId].filter(Boolean).join(' · '),row.episodeId));
                candidates.hidden=!result.candidates.length;
                status.textContent=result.candidates.length?'选中候选后保存。':sourceLabels[result.status] || '没有找到候选。';
            } catch {
                if (current(seq)) status.textContent='查找失败，请重试。';
            } finally { if (current(seq)) fields.disabled=false; }
        });
        candidates.addEventListener('change',()=>{
            if (candidates.value) {kind.value='dandanplay';id.value=candidates.value;}
        });
        async function save(episodeId) {
            if (fields.disabled) return;
            const seq=++revision;
            fields.disabled=true;
            status.textContent='正在保存…';
            const write=ctx.sourceSave=request(path+'Preference',{method:'PUT',body:{kind:kind.value,episodeId},signal});
            try {
                await write;
                if (active(ctx)) reloadSource(ctx);
                if (current(seq)) await readChoice();
            } catch (error) {
                if (error.status===409) {
                    if (active(ctx)) reloadSource(ctx);
                    if (current(seq)) await readChoice();
                } else if (current(seq)) {
                    fields.disabled=false;
                    status.textContent='保存失败，请重试。';
                }
            } finally { if (ctx.sourceSave===write) ctx.sourceSave=undefined; }
        }
        fields.querySelector('[data-source=save]').addEventListener('click',()=>{
            const text=id.value.trim(), value=Number(text);
            if (!/^\d+$/.test(text) || !Number.isSafeInteger(value) || value<=0) {
                status.textContent='请输入有效的正整数编号。';id.focus();return;
            }
            save(value);
        });
        fields.querySelector('[data-source=clear]').addEventListener('click',()=>save(null));
    }
    function setupAppearance(dialog,ctx) {
        const settings=dialog.querySelector('.dmk-settings');
        let container=settings;
        const syncFields=[];
        function apply(key,storage,value) {
            ctx.prefs[key]=value;
            localStorage.setItem(userKey()+storage,String(value));
            if (key==='chConvert') {
                clearSource(ctx);
                applyMode(ctx);
            } else {
                releaseGraphics();
                refresh();
            }
        }
        function field(label,key,storage,type,options={},external=false) {
            const row=document.createElement('label');row.className='dmk-field';
            const name=document.createElement('span');name.textContent=label;
            const input=document.createElement(['select','textarea'].includes(type)?type:'input');
            if (type==='select') {
                for (const [v,text] of Object.entries(options)) input.add(new Option(text,v));
            } else {
                if (type!=='textarea') input.type=type;
                Object.assign(input,options);
            }
            input.value=ctx.prefs[key];
            syncFields.push(()=>{input.value=ctx.prefs[key];});
            if (external) row.dataset.external='';
            input.addEventListener('change',()=>{
                const numeric=typeof ctx.prefs[key]==='number';
                const value=numeric?Number(input.value):input.value;
                if (numeric && (!Number.isFinite(value) || !input.checkValidity())) {
                    input.value=ctx.prefs[key];return;
                }
                apply(key,storage,value);
            });
            row.append(name,input);container.append(row);
            return input;
        }
        function checkboxRow(entries,external=false) {
            const row=document.createElement('div'); row.className='dmk-checks';
            if (external) row.dataset.external='';
            for (const [label,key,storage,bit] of entries) {
                const el=document.createElement('label'), input=document.createElement('input');
                input.type='checkbox';
                const sync=()=>{input.checked=bit ? !(ctx.prefs[key]&bit) : !!ctx.prefs[key];};
                syncFields.push(sync);
                sync();
                input.addEventListener('change',()=>{
                    const value=bit ? (input.checked ? ctx.prefs[key]&~bit : ctx.prefs[key]|bit) : Number(input.checked);
                    apply(key,storage,value);
                });
                el.append(input,document.createTextNode(label));row.append(el);
            }
            container.append(row);
        }
        field('不透明度','opacity','danmakuopacity','range',{min:'0.1',max:'1',step:'.05'});
        field('显示区域','heightRatio','danmakuheight','range',{min:'.15',max:'1',step:'.05'});
        field('字号 (px)','fontSize','danmakusize','number',{min:'12',max:'48'});
        field('弹幕字体','fontFamily','danmakuFontFamily','text',{placeholder:'例如 Noto Sans CJK SC'});
        field('站外字形','fontOptions','danmakuFontOptions','text',{placeholder:'例如 bold 或 italic'},true);
        field('速度 (px/s)','speed','danmakuspeed','number',{min:'50',max:'600'});
        field('站外偏移 (秒)','curEpOffset','offset.'+ctx.item,'number',{min:'-600',max:'600',step:'.1'},true);
        field('站外密度限制','danmakuDensityLimit','danmakuDensityLimit','select',{0:'不限',1:'低',2:'中',3:'高'},true);
        field('兼容源文字','chConvert','chConvert','select',{0:'保持原文',1:'转为简体',2:'转为繁体'},true)
            .title='简繁转换由弹弹play 兼容源提供';
        checkboxRow([['防重叠','useAnitOverlap','useAnitOverlap'],['合并相似弹幕','mergeSimilar','danmakuMergeSimilar']],true);
        const filters=document.createElement('details');
        filters.dataset.external='';
        const summary=document.createElement('summary');
        summary.textContent='站外屏蔽规则';
        container=document.createElement('div');
        container.className='dmk-settings';
        filters.append(summary,container);
        settings.append(filters);
        checkboxRow([['显示顶部','danmakuModeFilter','danmakuModeFilter',2],['显示底部','danmakuModeFilter','danmakuModeFilter',1],['显示滚动','danmakuModeFilter','danmakuModeFilter',4]]);
        checkboxRow([['哔哩哔哩','danmakuFilter','danmakuFilter',1],['巴哈姆特','danmakuFilter','danmakuFilter',2],['弹弹play','danmakuFilter','danmakuFilter',4],['其他来源','danmakuFilter','danmakuFilter',8]]);
        checkboxRow([['屏蔽关键词','blockEnableKeywords','danmakuBlockEnableKeywords'],['屏蔽发送者','blockEnableUsers','danmakuBlockEnableUsers'],['屏蔽颜色','blockEnableColors','danmakuBlockEnableColors']]);
        field('关键词','blockKeywords','danmakuBlockKeywords','textarea',{rows:2,placeholder:'每行一个词或 /正则/'});
        field('发送者','blockUsers','danmakuBlockUsers','textarea',{rows:2,placeholder:'每行一个发送者'});
        field('颜色','blockColors','danmakuBlockColors','text',{placeholder:'例如 #ff0000, #00ff00'});
        field('合并阈值 (%)','mergeThreshold','danmakuMergeThreshold','number',{min:'50',max:'100'});
        checkboxRow([['移除正文末尾的点赞数','stripLikeSuffix','danmakuStripLikeSuffix']]);

        const backup=document.createElement('details');
        backup.className='dmk-backup';
        backup.innerHTML=`<summary>导入或导出显示设置</summary>
            <textarea rows="4" maxlength="524288" aria-label="显示设置 JSON" placeholder="粘贴设置 JSON，或导出后复制到其他设备"></textarea>
            <button type="button" data-backup="import">导入</button><button type="button" data-backup="export">导出</button>
            <output aria-live="polite"></output>`;
        settings.append(backup);
        const json=backup.querySelector('textarea'), feedback=backup.querySelector('output');
        backup.querySelector('[data-backup=export]').addEventListener('click',()=>{
            json.value=settingsBackup(ctx.prefs);
            json.focus();
            json.select();
            feedback.textContent='已选中显示设置，可复制保存。';
        });
        backup.querySelector('[data-backup=import]').addEventListener('click',()=>{
            try {
                const oldConversion=ctx.prefs.chConvert;
                const count=importBackup(json.value,ctx.prefs);
                if (!count) {feedback.textContent='没有找到可导入的显示设置。';return;}
                if (oldConversion!==ctx.prefs.chConvert) clearSource(ctx);
                for (const sync of syncFields) sync();
                applyMode(ctx);
                // An old full backup can include private server credentials. Remove
                // the pasted payload once its allowlisted display fields are read.
                json.value='';
                feedback.textContent='已导入 '+count+' 项显示设置。';
            } catch {
                feedback.textContent='导入失败，请检查设置 JSON。';
            }
        });
    }

    function refresh() {
        const ctx=state, player=video();
        if (!ctx || !ctx.policy || ctx.policy==='off' || !player || player.ended) return;
        if (!controls?.isConnected || !controls.closest(activeVideoView)) syncControls();
        const mode=displayMode(ctx);
        if (mode==='off') return;
        const rect=player.getBoundingClientRect();
        const parent=document.fullscreenElement || player.closest('.videoPlayerContainer') || document.body;
        if (parent===player || !rect.width || !rect.height) return;
        if (mode==='all' && ctx.external.length && (player!==externalVideo || !document.getElementById('danmakuWrapper')?.isConnected)) {
            overlay.draw(player,ctx.external,{...ctx.prefs,curEpOffset:ctx.prefs.curEpOffset-ctx.offset/1000});
            externalVideo=player;
        }
        if (ctx.member && ctx.comments.length) renderGroup(ctx,player,parent,rect);
        else if (groupLayer) clearGroup();
    }

    const fixedDurationMs = 4000;
    const groupInset = 8;

    function createGroupRow(comment, mode, width, duration, elapsed) {
        const node = document.createElement('span');
        node.className = 'dmk-group-comment';
        node.dataset.mode = mode;
        node.dataset.mine = String(comment.isMine === true);
        node.textContent = comment.text;
        node.style.cssText = 'position:absolute;box-sizing:border-box;width:max-content;padding:1px;line-height:1.35';
        if (comment.isMine) {
            Object.assign(node.style, {padding:'1px .28em', border:'1px solid #ff9f45', borderRadius:'2px',
                boxShadow:'inset 0 0 0 .5px #ff9f45'});
        }
        node.style.color = /^#[\da-f]{6}$/i.test(comment.color) ? comment.color : '#ffffff';
        groupLayer.append(node);
        if (mode !== 'scroll') {
            Object.assign(node.style, {left:'50%', transform:'translateX(-50%)', textAlign:'center',
                maxWidth:'calc(100% - '+2*groupInset+'px)', whiteSpace:'pre-wrap', overflowWrap:'anywhere'});
            // Fixed comments can wrap on narrow screens. Measure once, when inserting the box.
            return {node, mode, height:node.offsetHeight};
        }
        node.style.left = '0';
        node.style.whiteSpace = 'pre';
        // A locally sent comment starts inside the picture, including when the viewer is paused.
        const start = comment.localEcho ? Math.max(0,width - node.offsetWidth - groupInset) : width;
        const effect = node.animate([{transform:'translateX('+start+'px)'}, {transform:'translateX(-100%)'}],
            {duration, easing:'linear', fill:'both'});
        effect.currentTime = elapsed;
        return {node, mode, effect, height:0};
    }

    function placeGroupRows(height, fontSize, heightRatio) {
        const pitch = Math.ceil(fontSize*1.35 + 7);
        const count = Math.max(1,Math.floor((height-2*groupInset)/pitch));
        const scrollLanes = Math.min(6,count,Math.max(1,Math.floor(height*heightRatio/pitch)));
        const load = Array(count).fill(0);
        // Reserve pinned boxes first. Keep moving boxes on their previous lane when possible.
        const current = [...rows.values()];
        for (const row of [...current.filter(r=>!r.effect), ...current.filter(r=>r.effect)]) {
            const bottom = row.mode === 'bottom';
            const limit = row.effect ? scrollLanes : count;
            const span = Math.min(limit,Math.max(1,Math.ceil((row.height+2)/pitch)));
            const last = limit - span;
            let lane = 0, best = Infinity;
            for (let i=0; i<=last; i++) {
                const candidate = bottom ? last-i : i;
                let cost = 0;
                for (let s=candidate; s<candidate+span; s++) cost += load[s];
                if (cost < best || (row.effect && cost===best && row.lane===candidate)) {
                    best = cost;
                    lane = candidate;
                }
            }
            for (let s=lane; s<lane+span; s++) load[s]++;
            row.lane = lane;
            if (bottom) row.node.style.bottom = (groupInset+(count-lane-span)*pitch)+'px';
            else row.node.style.top = (groupInset+lane*pitch)+'px';
        }
    }

    function renderGroup(ctx,player,parent,rect) {
        if (!groupLayer) {
            groupLayer=document.createElement('div'); groupLayer.className='danmaku-group-layer';
            groupLayer.setAttribute('aria-hidden','true');
            groupLayer.style.cssText='position:fixed;pointer-events:none;overflow:hidden;z-index:5;' +
                'font-weight:800;-webkit-text-stroke:2px #000;paint-order:stroke fill';
        }
        if (groupLayer.parentElement!==parent) parent.append(groupLayer);
        const p=ctx.prefs;
        const header=document.querySelector('.osdHeader:not(.osdHeader-hidden) .headerTop')?.getBoundingClientRect();
        const toolbar=controls?.closest('.videoOsdBottom-maincontrols:not(.videoOsdBottom-hidden)')?.querySelector('.osdControls')?.getBoundingClientRect();
        const top=header?.height ? Math.max(rect.top,Math.min(header.bottom,rect.top+rect.height*.3)) : rect.top;
        const bottom=toolbar?.height ? Math.min(rect.bottom,Math.max(toolbar.top,rect.bottom-rect.height*.3)) : rect.bottom;
        const height=bottom-top;
        let layoutChanged=groupLayer.style.height!==height+'px';
        const fontSize=p.fontSize+2;
        const key=[rect.width,fontSize,p.fontFamily,p.speed,p.heightRatio].join(',');
        if (geometry!==key) {
            for (const row of rows.values()) {row.effect?.cancel();row.node.remove();}
            rows.clear();geometry=key;
            groupLayer.style.fontSize=fontSize+'px';
            groupLayer.style.fontFamily=p.fontFamily;
        }
        Object.assign(groupLayer.style,{left:rect.left+'px',top:top+'px',width:rect.width+'px',
            height:height+'px',opacity:p.opacity});
        const now=position(ctx,player), scrollDuration=Math.max(1800,Math.ceil(rect.width*1000/p.speed));
        const earliest=now-Math.max(scrollDuration,fixedDurationMs);
        const comments=ctx.comments;
        let lo=0,hi=comments.length;
        while (lo<hi) {
            const mid=(lo+hi)>>>1;
            if (comments[mid].positionMs<earliest) lo=mid+1;else hi=mid;
        }
        const visible=new Set();
        for (let n=lo;n<comments.length && comments[n].positionMs<=now;++n) {
            const c=comments[n];
            const mode = c.mode==='top' || c.mode==='bottom' ? c.mode : 'scroll';
            const duration = mode==='scroll' ? scrollDuration : fixedDurationMs;
            const elapsed=now-c.positionMs;
            if (elapsed>=duration) continue;
            const key = commentKey(c);
            visible.add(key);
            let row=rows.get(key);
            if (!row) {
                row=createGroupRow(c,mode,rect.width,duration,elapsed);
                rows.set(key,row);
                layoutChanged=true;
            }
            if (!row.effect) continue;
            if (Math.abs(Number(row.effect.currentTime)-elapsed)>140 || player.paused) row.effect.currentTime=elapsed;
            if (row.effect.playbackRate!==player.playbackRate) row.effect.playbackRate=player.playbackRate;
            if (player.paused && row.effect.playState!=='paused') row.effect.pause();
            if (!player.paused && row.effect.playState!=='running') row.effect.play();
        }
        for (const [id,row] of rows) if (!visible.has(id)) {
            row.effect?.cancel();row.node.remove();rows.delete(id);
            layoutChanged=true;
        }
        if (layoutChanged) placeGroupRows(height,fontSize,p.heightRatio);
    }

    function observe(report,stopped) {
        const item=report?.ItemId,source=report?.MediaSourceId;
        if (stopped) {
            if (state?.item===item && (!report.PlaySessionId || state.session===report.PlaySessionId)) endPlayback();
            return;
        }
        if (!/^[\da-f-]{32,36}$/i.test(item || '') || typeof source!=='string' || !source) return;
        const player=video(),hasPosition=player && Number.isFinite(player.currentTime) && Number.isFinite(report.PositionTicks);
        // Jellyfin sets an offset only for progressive transcodes that reset timestamps.
        // hls.js attaches a MediaSource blob URL while native HLS uses the playlist URL.
        const src=player?.currentSrc || '';
        const absoluteTime=report.PlayMethod==='DirectPlay' || report.PlayMethod==='DirectStream'
            || src.startsWith('blob:') || /\.m3u8(?:[?#]|$)|[?&]copytimestamps=true(?:[&#]|$)/i.test(src);
        const offset=!absoluteTime && hasPosition ? Math.round(report.PositionTicks/10000-player.currentTime*1000) : 0;
        if (state?.item===item && state.source===source && (!report.PlaySessionId || !state.session || state.session===report.PlaySessionId)) {
            state.session ||= report.PlaySessionId;
            if ((absoluteTime && state.offset!==0) || (hasPosition && Math.abs(offset-state.offset)>350)) {
                state.offset=offset;
                externalVideo=undefined;
            }
            if (Date.now()-state.lastPolicyAt>30000) readPolicy(state);
            if (state.groupEnabled && displayMode(state)!=='off' && !state.groupLoading && Date.now()-state.lastGroupAt>15000) loadGroup(state);
            refresh();
            return;
        }
        endPlayback();
        const ctx=state={item,source,session:report.PlaySessionId,offset,prefs:readPreferences(item),
            lifetime:new AbortController(),comments:[],ownPosts:new Map(),external:[],policy:undefined,policyPending:false,member:undefined,
            draft:{text:'',color:'#ffffff',mode:'scroll'},feedback:''};
        readPolicy(ctx);
    }
    // Jellyfin mounts this form in its own viewshow handler before the event bubbles.
    document.addEventListener('viewshow',event=>{
        const page=event.target;
        if (page.id!=='languagePreferencesPage') return;
        const save=page.querySelector('.settingsContainer form .btnSave');
        const owner=window.ApiClient?.getCurrentUserId?.();
        const target=event.detail?.params?.userId;
        if (!save || !owner || (target && target.replace(/-/g,'').toLowerCase()!==owner.replace(/-/g,'').toLowerCase())
            || page.querySelector('[data-dmk-account]')) return;

        const section=document.createElement('section');
        section.dataset.dmkAccount='';
        section.className='verticalSection verticalSection-extrabottompadding';
        section.innerHTML=`<h2 class="sectionTitle">弹幕</h2>
            <div class="checkboxContainer checkboxContainer-withDescription">
                <label><input is="emby-checkbox" type="checkbox" disabled><span>开启站内弹幕</span></label>
                <div class="fieldDescription checkboxFieldDescription">观看和发送站内弹幕。此设置按账号同步，更改后立即保存。</div>
            </div>
            <span role="status" aria-live="polite"></span>
            <span hidden><button is="emby-button" type="button" class="raised">重新读取</button></span>`;
        save.before(section);
        const input=section.querySelector('input'), status=section.querySelector('[role=status]'), retry=section.querySelector('button');
        const lifetime=new AbortController(), {signal}=lifetime;
        let saving=false, revision=0;
        async function load(message='') {
            if (saving) return;
            const read=++revision;
            input.disabled=true;
            retry.parentElement.hidden=true;
            try {
                const enabled=await groupPreference(undefined,signal);
                if (signal.aborted || read!==revision) return;
                input.checked=enabled;
                input.disabled=false;
                status.textContent=message;
            } catch {
                if (signal.aborted || read!==revision) return;
                status.textContent='暂时无法读取账号设置。';
                retry.parentElement.hidden=false;
            }
        }
        input.addEventListener('change',async()=>{
            saving=true;
            input.disabled=true;
            try {
                // A confirmed change should finish saving even if the user leaves this page.
                await groupPreference(input.checked);
                if (signal.aborted) return;
                input.disabled=false;
                status.textContent='已保存。';
            } catch {
                saving=false;
                if (!signal.aborted) await load('已重新读取服务器上的设置。');
            } finally { saving=false; }
        });
        retry.addEventListener('click',()=>load());
        window.addEventListener('danmaku-group-preference-changed',()=>load(),{signal});
        window.addEventListener('focus',()=>load(),{signal});
        const close=()=>{lifetime.abort();section.remove();};
        page.addEventListener('viewhide',close,{signal,once:true});
        page.addEventListener('viewdestroy',close,{signal,once:true});
        load();
    });

    // The player's normal authenticated reports carry the actual media version and
    // full episode timestamp, including a transcode stream's start offset.
    function reportPath(address) {
        try {
            const url = new URL(address, location.href);
            return url.origin === location.origin && url.pathname.match(/\/Sessions\/Playing(?:\/(Progress|Stopped))?\/?$/i);
        } catch { return null; }
    }

    function parseReport(body, match) {
        try { observe(JSON.parse(body), match[1]?.toLowerCase() === 'stopped'); } catch { /* Not a playback report. */ }
    }

    const originalFetch = window.fetch;
    window.fetch = function(input, init) {
        const match = reportPath(input?.url || input);
        if (match && typeof init?.body === 'string') parseReport(init.body, match);
        else if (match && input instanceof Request) input.clone().text().then(b => parseReport(b, match)).catch(() => {});
        return originalFetch.apply(this, arguments);
    };
    const originalOpen = XMLHttpRequest.prototype.open;
    const originalSend = XMLHttpRequest.prototype.send;
    const reportRequests = new WeakMap();
    XMLHttpRequest.prototype.open = function(method, url) {
        reportRequests.set(this, reportPath(url));
        return originalOpen.apply(this, arguments);
    };
    XMLHttpRequest.prototype.send = function(body) {
        const match = reportRequests.get(this);
        if (match && typeof body === 'string') parseReport(body, match);
        return originalSend.apply(this, arguments);
    };
    for (const name of ['loadedmetadata','timeupdate','playing','pause','seeked','ratechange','resize']) {
        document.addEventListener(name,e=>{
            if (!(e.target instanceof HTMLVideoElement)) return;
            refresh();
            if (panel?.open && state) updateSendTime(state,panel.querySelector('form'));
        },true);
    }
    document.addEventListener('viewshow',e=>{
        if (e.target.matches?.(activeVideoView) && video()) syncControls(e.target);
    });
    document.addEventListener('ended',e=>{if (e.target===video()) endPlayback();},true);
    document.addEventListener('fullscreenchange',()=>{releaseGraphics();refresh();placePanel();});
    window.addEventListener('resize',()=>{refresh();placePanel();});
    window.visualViewport?.addEventListener('resize',placePanel);
    window.addEventListener('danmaku-settings-changed',()=>{if (state) readPolicy(state);});
    window.addEventListener('danmaku-group-preference-changed',()=>{if (state) readGroupPreference(state);});
    window.addEventListener('pagehide',endPlayback);
})();
