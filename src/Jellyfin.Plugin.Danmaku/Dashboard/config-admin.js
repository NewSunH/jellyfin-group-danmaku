;(() => {
    'use strict';

    async function request(path, query, body, signal) {
        const client = window.ApiClient;
        const url = new URL(client.getUrl(path), location.href);
        if (url.origin !== location.origin) throw Error('只能连接当前 Jellyfin 服务器。');
        for (const [key, value] of Object.entries(query || {})) url.searchParams.set(key, value);
        const response = await fetch(url, {
            method: body === undefined ? 'GET' : 'PUT', redirect: 'error',
            headers: { Authorization: 'MediaBrowser Token="' + client.accessToken() + '"', 'Content-Type': 'application/json' },
            credentials: 'same-origin', cache: 'no-store', signal,
            body: body === undefined ? undefined : JSON.stringify(body)
        });
        if (!response.ok) {
            const messages = {400:'输入无效，请检查服务地址、凭据或节目编号。',403:'需要管理员权限。',404:'找不到此媒体或来源。'};
            throw Error(messages[response.status] || '请求失败（HTTP ' + response.status + '）。');
        }
        return response.status === 204 ? null : response.json();
    }

    function message(form, text) { form.querySelector('[role="status"]').textContent = text; }

    function onSubmit(form, handler) {
        form.onsubmit = async event => {
            event.preventDefault();
            const save = form.querySelector('[type="submit"]');
            save.disabled = true;
            try { await handler(); } catch (error) { message(form, error.message); }
            finally { save.disabled = false; }
        };
    }

    function title(item) {
        if (item.Type !== 'Episode') return item.Name + (item.ProductionYear ? '（' + item.ProductionYear + '）' : '');
        const season = String(item.ParentIndexNumber ?? '?').padStart(2, '0');
        const episode = String(item.IndexNumber ?? '?').padStart(2, '0');
        return [item.SeriesName, 'S' + season + 'E' + episode, item.Name].filter(Boolean).join(' · ');
    }

    async function configureMembers(form, get, signal) {
        const endpoint = 'Danmaku/Group/MembershipPolicy';
        const editor = form.querySelector('[data-member-editor]');
        const mode = form.querySelector('#dm-member-mode');
        const list = form.querySelector('.danmaku-members');
        const save = form.querySelector('[type="submit"]');
        const summary = form.querySelector('#dm-member-summary');
        const checkboxes = [];
        const selectedIds = () => checkboxes.filter(input => input.checked).map(input => input.value);
        const draft = () => ({mode:mode.value, userIds:selectedIds()});
        let saved;

        editor.disabled = save.disabled = true;
        form.onsubmit = event => event.preventDefault();
        list.replaceChildren();
        summary.textContent = '';
        message(form, '正在读取成员规则…');
        try {
            const [users, policy] = await Promise.all([get('Users'), get(endpoint)]);
            if (signal.aborted) return;
            if (!['allowlist','denylist'].includes(policy.mode) || !Array.isArray(policy.userIds))
                throw Error('服务器返回的成员规则无效。');
            mode.value = policy.mode;
            const normalize = id => id.replace(/-/g, '').toLowerCase();
            const selected = new Set(policy.userIds.map(normalize));
            for (const user of users) {
                const label = document.createElement('label');
                label.style.cssText = 'display:inline-flex;align-items:center;gap:.4em;padding:.5em 1em .5em 0';
                const input = document.createElement('input');
                input.type = 'checkbox';
                input.value = user.Id;
                input.checked = selected.has(normalize(user.Id));
                label.append(input, document.createTextNode(user.Name));
                list.append(label);
                checkboxes.push(input);
            }
            saved = JSON.stringify(draft());
        } catch (error) {
            if (!signal.aborted) message(form, error.message);
            return;
        }

        function updateSummary() {
            const allowlist = mode.value === 'allowlist';
            const selected = selectedIds().length;
            const allowed = allowlist ? selected : checkboxes.length - selected;
            const changed = JSON.stringify(draft()) !== saved;
            form.querySelector('[data-member-legend]').textContent = allowlist ? '允许的账号' : '排除的账号';
            form.querySelector('#dm-member-hint').textContent = allowlist
                ? '新账号需要加入白名单。名单为空时，所有账号都不能收发站内弹幕。'
                : '新账号默认可以收发站内弹幕。名单为空时，所有账号都可以收发。';
            summary.textContent = '已勾选 ' + selected + ' 个账号，' + allowed + ' / ' + checkboxes.length
                + ' 个现有账号可收发站内弹幕。' + (changed ? '更改尚未保存。' : '');
            save.disabled = !changed;
        }
        editor.disabled = false;
        message(form, '');
        updateSummary();
        let previousMode = mode.value;
        mode.onchange = () => {
            if (mode.value === previousMode) return;
            previousMode = mode.value;
            // Checked means allowed in one mode and excluded in the other. Preserve
            // each existing account's draft access when changing the default for new users.
            for (const input of checkboxes) input.checked = !input.checked;
            message(form, '已转换名单，现有账号的收发资格保持一致。');
            updateSummary();
        };
        list.onchange = () => { message(form, ''); updateSummary(); };
        for (const button of form.querySelectorAll('[data-select]')) {
            button.onclick = () => {
                for (const input of checkboxes) input.checked = button.dataset.select === 'all';
                message(form, '');
                updateSummary();
            };
        }
        form.onsubmit = async event => {
            event.preventDefault();
            if (save.disabled) return;
            const policy = draft();
            editor.disabled = save.disabled = true;
            try {
                await get(endpoint, null, policy);
                if (!signal.aborted) {
                    saved = JSON.stringify(policy);
                    message(form, '已保存成员规则。');
                }
            } catch (error) {
                if (!signal.aborted) message(form, error.message);
            } finally {
                if (!signal.aborted) { editor.disabled = false; updateSummary(); }
            }
        };
    }

    function configureOverrides(form, get) {
        const search = form.querySelector('#dm-search');
        const results = form.querySelector('#dm-item');
        const episodes = form.querySelector('#dm-episode');
        const kind = form.querySelector('#dm-kind');
        const id = form.querySelector('#dm-source-id');
        const candidates = form.querySelector('#dm-candidates');
        const controls = form.querySelector('[data-source-controls]');
        let revision = 0;
        let current = null;
        const sourcePath = suffix => 'Danmaku/Sources/Items/' + current + '/' + suffix;

        function reset() {
            current = null;
            controls.disabled = true;
            candidates.hidden = true;
            candidates.replaceChildren();
            id.value = '';
            kind.value = 'dandanplay';
            return ++revision;
        }

        async function selectItem(value) {
            const seq = reset();
            if (!value) return;
            current = value;
            try {
                const saved = await get(sourcePath('Override'));
                if (seq !== revision) return;
                id.value = saved.episodeId ?? '';
                kind.value = saved.kind || 'dandanplay';
                controls.disabled = false;
                message(form, saved.episodeId ? '当前使用管理员指定的来源。' : '当前使用自动匹配。');
            } catch (error) { if (seq === revision) message(form, error.message); }
        }

        async function searchLibrary() {
            const seq = reset();
            results.replaceChildren(new Option('选择条目',''));
            form.querySelector('[data-episodes]').hidden = true;
            if (!search.value.trim()) { message(form, '请输入片名。'); return; }
            message(form,'正在搜索媒体库…');
            try {
                const data = await get('Items', {UserId:window.ApiClient.getCurrentUserId(), Recursive:true, SearchTerm:search.value.trim(), IncludeItemTypes:'Movie,Series,Episode,Video', Limit:75});
                if (seq !== revision) return;
                for (const item of data.Items) {
                    const option = new Option(title(item),item.Id);
                    option.dataset.kind = item.Type;
                    results.add(option);
                }
                message(form,data.Items.length ? '选择要指定来源的条目。' : '没有搜到匹配的条目。');
            } catch (error) { if (seq === revision) message(form,error.message); }
        }
        form.querySelector('[data-action="search"]').onclick = searchLibrary;
        search.onkeydown = event => { if (event.key === 'Enter') { event.preventDefault(); searchLibrary(); } };
        results.onchange = async () => {
            const series = results.selectedOptions[0]?.dataset.kind === 'Series';
            form.querySelector('[data-episodes]').hidden = !series;
            if (!series) { await selectItem(results.value); return; }
            const seq = reset();
            episodes.replaceChildren(new Option('选择集数',''));
            try {
                const data = await get('Shows/' + results.value + '/Episodes',{UserId:window.ApiClient.getCurrentUserId()});
                if (seq !== revision) return;
                for (const item of data.Items) episodes.add(new Option(title(item),item.Id));
                message(form,'选择要指定来源的一集。');
            } catch (error) { if (seq === revision) message(form,error.message); }
        };
        episodes.onchange = () => selectItem(episodes.value);
        form.querySelector('[data-action="candidates"]').onclick = async () => {
            const seq = revision;
            candidates.hidden = true;
            message(form,'正在查找候选弹幕…');
            try {
                const data = await get(sourcePath('Candidates'));
                if (seq !== revision) return;
                candidates.replaceChildren(new Option('选择候选条目',''));
                for (const row of data.candidates) candidates.add(new Option([row.title,row.episodeTitle,row.episodeId].filter(Boolean).join(' · '), row.episodeId));
                candidates.hidden = data.candidates.length === 0;
                const messages = {unconfigured:'请先配置自动匹配服务。',unavailable:'弹幕服务暂时无法访问。',disabled:'请先启用外部弹幕。'};
                message(form, data.candidates.length ? '选中候选项后保存。' : messages[data.status] || '没有搜到候选项，可以手动填写编号。');
            } catch (error) { if (seq === revision) message(form,error.message); }
        };
        candidates.onchange = () => { if (candidates.value) { kind.value = 'dandanplay'; id.value = candidates.value; } };
        const saveOverride = async episodeId => {
            if (!current) throw Error('请先选择媒体。');
            const seq = revision;
            await get(sourcePath('Override'),null,{episodeId,kind:kind.value});
            if (seq !== revision) return;
            if (episodeId === null) { id.value = ''; kind.value = 'dandanplay'; }
            message(form,episodeId === null ? '已恢复自动匹配。' : '已保存指定来源。');
        };
        onSubmit(form,async () => {
            const number = Number(id.value);
            if (!Number.isSafeInteger(number) || number <= 0) throw Error('请输入有效的正整数编号。');
            await saveOverride(number);
        });
        form.querySelector('[data-action="clear"]').onclick = () => saveOverride(null).catch(e=>message(form,e.message));
    }

    document.addEventListener('viewshow', event => {
        const page = event.target;
        if (page.id !== 'DanmakuGroupConfig') return;
        page.danmakuRequest?.abort();
        const controller = new AbortController();
        page.danmakuRequest = controller;
        const get = (path,query,body) => request(path,query,body,controller.signal);
        const section = key => page.querySelector('[data-section="'+key+'"]');
        async function load(form, init) {
            form.querySelector('[type="submit"]').disabled = true;
            try { await init(); if (!controller.signal.aborted) form.querySelector('[type="submit"]').disabled = false; }
            catch (error) { if (!controller.signal.aborted) message(form,error.message); }
        }
        const mode = section('mode');
        const modeInput = mode.querySelector('select');
        load(mode, async () => { modeInput.value = (await get('Danmaku/Settings')).mode; });
        onSubmit(mode,async () => {
            await get('Danmaku/Settings',null,{mode:modeInput.value});
            window.dispatchEvent(new Event('danmaku-settings-changed'));
            message(mode,'已保存播放模式。');
        });

        configureMembers(section('members'), get, controller.signal);

        const form = section('provider');
        const base = form.querySelector('#dm-provider');
        const appId = form.querySelector('#dm-app-id');
        const secret = form.querySelector('#dm-app-secret');
        const clear = form.querySelector('#dm-clear-secret');
        async function showProvider() {
            const config = await get('Danmaku/Sources/Provider');
            base.value = config.baseUrl || '';
            appId.value = config.appId || '';
            secret.value = ''; clear.checked = false;
            secret.placeholder = config.hasSecret ? '已保存，留空可保留' : '按服务要求填写';
        }
        load(form,showProvider);
        onSubmit(form,async () => {
            const config = {baseUrl:base.value.trim(),appId:appId.value.trim()};
            if (clear.checked || secret.value) config.appSecret = clear.checked ? '' : secret.value;
            await get('Danmaku/Sources/Provider',null,config);
            await showProvider();
            message(form,'已保存匹配服务。');
        });
        configureOverrides(section('override'),get);
    });
})();
