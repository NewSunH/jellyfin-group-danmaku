;(() => {
    'use strict';

    async function request(path, query, body, signal, method) {
        const client = window.ApiClient;
        const url = new URL(client.getUrl(path), location.href);
        if (url.origin !== location.origin) throw Error('只能连接当前 Jellyfin 服务器。');
        for (const [key, value] of Object.entries(query || {})) url.searchParams.set(key, value);
        const response = await fetch(url, {
            method: method || (body === undefined ? 'GET' : 'PUT'), redirect: 'error',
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

    function configureOverrides(form, get) {
        const search = form.querySelector('#dm-search');
        const results = form.querySelector('#dm-item');
        const episodes = form.querySelector('#dm-episode');
        const kind = form.querySelector('#dm-kind');
        const id = form.querySelector('#dm-source-id');
        const candidates = form.querySelector('#dm-candidates');
        const address = form.querySelector('#dm-override-url');
        const lookupTitle = form.querySelector('#dm-lookup-title');
        const lookupEpisode = form.querySelector('#dm-lookup-episode');
        const controls = form.querySelector('[data-source-controls]');
        let revision = 0;
        let current = null;
        const sourcePath = suffix => 'Danmaku/Sources/Items/' + current + '/' + suffix;

        function clearCandidates() {
            revision++;
            candidates.hidden = true;
            candidates.replaceChildren();
            id.value = '';
        }

        function showKind() {
            const custom = kind.value === 'custom';
            form.querySelector('[data-custom-provider]').hidden = !custom;
            address.disabled = !custom;
            address.required = custom;
            const lookup = kind.value !== 'bilibili';
            form.querySelector('[data-lookup]').hidden = !lookup;
            lookupEpisode.disabled = !lookup;
        }

        function serviceAddress() {
            if (kind.value !== 'custom') return null;
            if (!address.value.trim() || !address.checkValidity()) throw Error('请填写本条目的弹幕服务地址。');
            return address.value.trim().replace(/\/+$/, '');
        }

        function reset() {
            current = null;
            controls.disabled = true;
            clearCandidates();
            address.value = lookupTitle.value = lookupEpisode.value = '';
            kind.value = 'dandanplay';
            showKind();
            return revision;
        }
        kind.onchange = () => { clearCandidates(); showKind(); };
        address.oninput = lookupTitle.oninput = lookupEpisode.oninput = clearCandidates;

        async function selectItem(value) {
            const seq = reset();
            if (!value) return;
            current = value;
            try {
                const saved = await get(sourcePath('Override'));
                if (seq !== revision) return;
                id.value = saved.episodeId ?? '';
                address.value = saved.baseUrl || '';
                kind.value = saved.baseUrl ? 'custom' : saved.kind || 'dandanplay';
                showKind();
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
            const seq = ++revision;
            candidates.hidden = true;
            message(form,'正在查找候选弹幕…');
            try {
                if (!lookupEpisode.checkValidity()) throw Error('弹幕库集号应为正整数。');
                const data = await get(sourcePath('Candidates'), null, {
                    baseUrl:serviceAddress(), title:lookupTitle.value.trim(), episodeNumber:lookupEpisode.value ? Number(lookupEpisode.value) : null
                }, 'POST');
                if (seq !== revision) return;
                candidates.replaceChildren(new Option('选择候选条目',''));
                for (const row of data.candidates) candidates.add(new Option([row.title,row.episodeTitle,row.episodeId].filter(Boolean).join(' · '), row.episodeId));
                candidates.hidden = data.candidates.length === 0;
                const messages = {unconfigured:'请先配置自动匹配服务。',unavailable:'弹幕服务暂时无法访问。',disabled:'请先启用外部弹幕。'};
                message(form, data.candidates.length ? '选中候选项后保存。' : messages[data.status] || '没有搜到候选项，可以手动填写编号。');
            } catch (error) { if (seq === revision) message(form,error.message); }
        };
        candidates.onchange = () => { if (candidates.value) id.value = candidates.value; };
        const saveOverride = async episodeId => {
            if (!current) throw Error('请先选择媒体。');
            const seq = revision;
            await get(sourcePath('Override'),null,{episodeId,kind:kind.value === 'bilibili' ? 'bilibili' : 'dandanplay',
                baseUrl:episodeId === null ? null : serviceAddress()});
            if (seq !== revision) return;
            if (episodeId === null) { await selectItem(current); return; }
            message(form,'已保存指定来源。');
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
        const get = (path,query,body,method) => request(path,query,body,controller.signal,method);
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
