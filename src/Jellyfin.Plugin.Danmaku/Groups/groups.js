// Private comments travel only to the Jellyfin server serving this player.
;(() => {
    'use strict';
    if (window.__danmakuPrivateGroup) return;
    window.__danmakuPrivateGroup = true;

    document.addEventListener('viewshow', event => {
        const page = event.target;
        if (page.id !== 'DanmakuGroupConfig') return;
        const form = page.querySelector('form');
        const list = form.querySelector('.danmaku-members');
        const save = form.querySelector('button');
        const status = form.querySelector('[role=status]');
        const key = id => id.replace(/-/g, '').toLowerCase();
        async function refreshMembers() {
            save.disabled = true;
            list.replaceChildren();
            status.textContent = '';
            try {
                const [users, members] = await Promise.all([
                    ApiClient.getUsers(),
                    ApiClient.getJSON(ApiClient.getUrl('Danmaku/Group/Members'))
                ]);
                const selected = new Set(members.map(key));
                for (const user of users) {
                    const label = document.createElement('label');
                    label.style.display = 'block';
                    const input = document.createElement('input');
                    input.type = 'checkbox';
                    input.value = user.Id;
                    input.checked = selected.has(key(user.Id));
                    label.append(input, document.createTextNode(' ' + user.Name));
                    list.append(label);
                }
                save.disabled = false;
            } catch {
                status.textContent = '无法读取成员，请使用管理员账号重试。';
            }
        }
        refreshMembers();
        form.onsubmit = async event => {
            event.preventDefault();
            const ids = Array.from(list.querySelectorAll('input:checked'), option => option.value);
            save.disabled = true;
            try {
                await ApiClient.ajax({type: 'PUT', url: ApiClient.getUrl('Danmaku/Group/Members'), contentType: 'application/json', data: JSON.stringify(ids)});
                status.textContent = '成员已保存。重新打开视频后生效。';
            } catch {
                status.textContent = '保存失败，请重试。';
            } finally {
                save.disabled = false;
            }
        };
    });

    let state;
    let controls;
    let layer;
    const duration = 6000;
    const rows = new Map();

    function cleanup() {
        controls?.remove();
        layer?.remove();
        controls = layer = undefined;
        rows.clear();
    }

    function endpoint(path) {
        const api = window.ApiClient;
        if (!api?.accessToken()) throw Error('Login required');
        const url = new URL(api.getUrl(path), location.href);
        if (url.origin !== location.origin) throw Error('Unexpected server');
        return { url, token: api.accessToken() };
    }

    async function commentsRequest(context, message) {
        const { url, token } = endpoint('Danmaku/Group/Items/' + encodeURIComponent(context.item) + '/Comments');
        url.searchParams.set('mediaSourceId', context.source);
        const response = await fetch(url, {
            method: message ? 'POST' : 'GET',
            headers: { Authorization: 'MediaBrowser Token="' + token + '"', 'Content-Type': 'application/json' },
            credentials: 'same-origin', redirect: 'error', cache: 'no-store',
            body: message ? JSON.stringify(message) : undefined
        });
        if (!response.ok) throw Object.assign(Error('Group request failed'), {status: response.status});
        return response.json();
    }

    function video() {
        return document.querySelector('video.htmlvideoplayer') || document.querySelector('video');
    }

    function position(context, player) {
        return Math.max(0, Math.round(player.currentTime * 1000 + context.offset));
    }

    function requestId() {
        // getRandomValues also works on plain HTTP inside a home network.
        const bytes = crypto.getRandomValues(new Uint8Array(16));
        bytes[6] = (bytes[6] & 15) | 64;
        bytes[8] = (bytes[8] & 63) | 128;
        const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
        return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
    }

    function createControls(anchor) {
        controls = document.createElement('span');
        controls.className = 'danmaku-group-controls';
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'paper-icon-button-light';
        button.textContent = '群弹幕';
        button.title = '发送群内弹幕';
        const form = document.createElement('form');
        form.hidden = true;
        form.style.cssText = 'position:absolute;bottom:100%;left:5%;max-width:90%;background:#171717;color:white;padding:.65em;z-index:20';
        const input = document.createElement('input');
        input.type = 'text';
        input.maxLength = 240;
        input.placeholder = '只向群成员发送';
        input.ariaLabel = '群内弹幕内容';
        const send = document.createElement('button');
        send.type = 'submit';
        send.textContent = '发送';
        const status = document.createElement('span');
        status.setAttribute('role', 'status');
        form.append(input, send, status);
        for (const type of ['keydown', 'keyup', 'keypress']) {
            input.addEventListener(type, e => e.stopPropagation());
        }
        button.addEventListener('click', () => {
            form.hidden = !form.hidden;
            if (!form.hidden) input.focus();
        });
        // Reuse the same id on a failed network retry so a lost response cannot duplicate a post.
        let pending;
        input.addEventListener('input', () => { pending = undefined; });
        form.addEventListener('submit', async event => {
            event.preventDefault();
            const context = state;
            const player = video();
            if (!context || !player || send.disabled || !input.value.trim()) return;
            pending ??= { id: requestId(), positionMs: position(context, player), text: input.value.trim() };
            send.disabled = true;
            try {
                const posted = await commentsRequest(context, pending);
                if (state !== context) return;
                if (!context.comments.some(c => c.id === posted.id)) context.comments.push(posted);
                context.comments.sort((a, b) => a.positionMs - b.positionMs);
                status.textContent = ' 已发送';
                input.value = '';
                pending = undefined;
                refresh();
            } catch (error) {
                status.textContent = error.status === 403 ? ' 群成员权限已变更' : ' 发送失败，请重试';
                if (error.status === 403 && state === context) { context.allowed = false; cleanup(); }
            } finally { send.disabled = false; }
        });
        controls.append(button, form);
        anchor.after(controls);
    }

    function render(context, player, now) {
        const rect = player.getBoundingClientRect();
        const parent = document.fullscreenElement || player.closest('.videoPlayerContainer') || document.body;
        if (!layer) {
            layer = document.createElement('div');
            layer.className = 'danmaku-group-layer';
            layer.style.cssText = 'position:fixed;pointer-events:none;overflow:hidden;z-index:4';
        }
        if (parent !== player && layer.parentElement !== parent) parent.append(layer);
        Object.assign(layer.style, {left: rect.left+'px', top: rect.top+'px', width: rect.width+'px', height: rect.height+'px'});
        const comments = context.comments;
        // Binary search avoids scanning the full episode on every timeupdate.
        let lo = 0, hi = comments.length;
        while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            if (comments[mid].positionMs < now - duration) lo = mid + 1; else hi = mid;
        }
        const visible = new Set();
        for (let n = lo; n < comments.length && comments[n].positionMs <= now; ++n) {
            const c = comments[n];
            visible.add(c.id);
            let row = rows.get(c.id);
            if (!row) {
                const node = document.createElement('span');
                node.textContent = c.text;
                node.style.cssText = 'position:absolute;left:0;color:#fff;font:600 clamp(18px,2vw,30px) sans-serif;text-shadow:1px 1px 3px #000,-1px -1px 2px #000;white-space:pre';
                node.style.top = (4 + (n % 4) * 8) + '%';
                layer.append(node);
                const effect = node.animate([{transform:'translateX('+rect.width+'px)'},{transform:'translateX(-100%)'}], {duration, fill:'both'});
                row = { node, effect };
                rows.set(c.id, row);
            }
            const elapsed = now - c.positionMs;
            if (Math.abs(Number(row.effect.currentTime) - elapsed) > 140 || player.paused) row.effect.currentTime = elapsed;
            if (row.effect.playbackRate !== player.playbackRate) row.effect.playbackRate = player.playbackRate;
            if (player.paused && row.effect.playState !== 'paused') row.effect.pause();
            if (!player.paused && row.effect.playState !== 'running') row.effect.play();
        }
        for (const [id, row] of rows) {
            if (!visible.has(id)) { row.effect.cancel(); row.node.remove(); rows.delete(id); }
        }
    }

    function refresh() {
        const player = video();
        if (!state?.allowed || !player?.isConnected || player.ended) return;
        const anchor = document.querySelector('div[data-type="video-osd"] .btnPause, .videoOsdBottom .btnPause, .btnPause');
        if (anchor && !controls?.isConnected) createControls(anchor);
        render(state, player, position(state, player));
    }

    function observe(report, stopped) {
        const item = report?.ItemId;
        const source = report?.MediaSourceId;
        if (stopped) {
            if (state?.item === item && (!report.PlaySessionId || state.session === report.PlaySessionId)) {
                state = undefined; cleanup();
            }
            return;
        }
        if (!/^[\da-f-]{32,36}$/i.test(item || '') || typeof source !== 'string' || !source) return;
        const player = video();
        const offset = player && Number.isFinite(report.PositionTicks)
            ? Math.round(report.PositionTicks / 10000 - player.currentTime * 1000) : 0;
        if (state?.item === item && state.source === source && state.session === report.PlaySessionId) {
            if (player && Number.isFinite(report.PositionTicks)) state.offset = offset;
            refresh();
            return;
        }
        cleanup();
        const context = { item, source, session: report.PlaySessionId, offset, allowed:false, comments:[] };
        state = context;
        commentsRequest(context).then(comments => {
            if (state !== context) return;
            context.comments = comments.sort((a,b) => a.positionMs - b.positionMs);
            context.allowed = true;
            refresh();
        }).catch(() => { /* Other users have no group UI. */ });
    }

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
    for (const event of ['timeupdate','playing','pause','seeked','ratechange','resize']) {
        document.addEventListener(event, e => { if (e.target instanceof HTMLVideoElement) refresh(); }, true);
    }
    document.addEventListener('ended', e => { if (e.target instanceof HTMLVideoElement) cleanup(); }, true);
    document.addEventListener('fullscreenchange', refresh);
    window.addEventListener('resize', refresh);
    window.addEventListener('pagehide', () => { state = undefined; cleanup(); });
})();
