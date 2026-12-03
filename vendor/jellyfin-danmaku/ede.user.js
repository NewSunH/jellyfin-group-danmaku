// Adapted from RyoLee / Izumiko jellyfin-danmaku 1.62.0 under MIT.
// The original distribution, authors, and engine license are listed in THIRD_PARTY_NOTICES.md.
// This module provides playback rendering. Network, settings UI and source selection belong to the plug-in.
;(() => {
    'use strict';
    if (window.JellyfinDanmakuRenderer) return;
    /* https://cdn.jsdelivr.net/npm/danmaku/dist/danmaku.min.js */
    // prettier-ignore
    const EmbeddedDanmaku = (function(){"use strict";var t=function(){if("undefined"==typeof document)return"transform";for(var t=["oTransform","msTransform","mozTransform","webkitTransform","transform"],e=document.createElement("div").style,i=0;i<t.length;i++)if(t[i]in e)return t[i];return"transform"}();function e(t){var e=document.createElement("div");if(e.style.cssText="position:absolute;","function"==typeof t.render){var i=t.render();if(i instanceof HTMLElement)return e.appendChild(i),e}if(e.textContent=t.text,t.style)for(var n in t.style)e.style[n]=t.style[n];return e}var i={name:"dom",init:function(){var t=document.createElement("div");return t.style.cssText="overflow:hidden;white-space:nowrap;transform:translateZ(0);",t},clear:function(t){for(var e=t.lastChild;e;)t.removeChild(e),e=t.lastChild},resize:function(t,e,i){t.style.width=e+"px",t.style.height=i+"px"},framing:function(){},setup:function(t,i){var n=document.createDocumentFragment(),s=0,r=null;for(s=0;s<i.length;s++)(r=i[s]).node=r.node||e(r),n.appendChild(r.node);for(i.length&&t.appendChild(n),s=0;s<i.length;s++)(r=i[s]).width=r.width||r.node.offsetWidth,r.height=r.height||r.node.offsetHeight},render:function(e,i){i.node.style[t]="translate("+i.x+"px,"+i.y+"px)"},remove:function(t,e){t.removeChild(e.node),this.media||(e.node=null)}},n="undefined"!=typeof window&&window.devicePixelRatio||1,s=Object.create(null);function r(t,e){if("function"==typeof t.render){var i=t.render();if(i instanceof HTMLCanvasElement)return t.width=i.width,t.height=i.height,i}var r=document.createElement("canvas"),h=r.getContext("2d"),o=t.style||{};o.font=o.font||"10px sans-serif",o.textBaseline=o.textBaseline||"bottom";var a=1*o.lineWidth;for(var d in a=a>0&&a!==1/0?Math.ceil(a):1*!!o.strokeStyle,h.font=o.font,t.width=t.width||Math.max(1,Math.ceil(h.measureText(t.text).width)+2*a),t.height=t.height||Math.ceil(function(t,e){if(s[t])return s[t];var i=12,n=t.match(/(\d+(?:\.\d+)?)(px|%|em|rem)(?:\s*\/\s*(\d+(?:\.\d+)?)(px|%|em|rem)?)?/);if(n){var r=1*n[1]||10,h=n[2],o=1*n[3]||1.2,a=n[4];"%"===h&&(r*=e.container/100),"em"===h&&(r*=e.container),"rem"===h&&(r*=e.root),"px"===a&&(i=o),"%"===a&&(i=r*o/100),"em"===a&&(i=r*o),"rem"===a&&(i=e.root*o),void 0===a&&(i=r*o)}return s[t]=i,i}(o.font,e))+2*a,r.width=t.width*n,r.height=t.height*n,h.scale(n,n),o)h[d]=o[d];var u=0;switch(o.textBaseline){case"top":case"hanging":u=a;break;case"middle":u=t.height>>1;break;default:u=t.height-a}return o.strokeStyle&&h.strokeText(t.text,a,u),h.fillText(t.text,a,u),r}function h(t){return 1*window.getComputedStyle(t,null).getPropertyValue("font-size").match(/(.+)px/)[1]}var o={name:"canvas",init:function(t){var e=document.createElement("canvas");return e.context=e.getContext("2d"),e._fontSize={root:h(document.getElementsByTagName("html")[0]),container:h(t)},e},clear:function(t,e){t.context.clearRect(0,0,t.width,t.height);for(var i=0;i<e.length;i++)e[i].canvas=null},resize:function(t,e,i){t.width=e*n,t.height=i*n,t.style.width=e+"px",t.style.height=i+"px"},framing:function(t){t.context.clearRect(0,0,t.width,t.height)},setup:function(t,e){for(var i=0;i<e.length;i++){var n=e[i];n.canvas=r(n,t._fontSize)}},render:function(t,e){t.context.drawImage(e.canvas,Math.round(e.x*n),Math.round(e.y*n))},remove:function(t,e){e.canvas=null}},a=function(){if("undefined"!=typeof window){var t=window.requestAnimationFrame||window.mozRequestAnimationFrame||window.webkitRequestAnimationFrame;if(t)return t.bind(window)}return function(t){return setTimeout(t,50/3)}}(),d=function(){if("undefined"!=typeof window){var t=window.cancelAnimationFrame||window.mozCancelAnimationFrame||window.webkitCancelAnimationFrame;if(t)return t.bind(window)}return clearTimeout}();function u(t,e,i){for(var n=0,s=0,r=t.length;s<r-1;)i>=t[n=s+r>>1][e]?s=n:r=n;return t[s]&&i<t[s][e]?s:r}function m(t){return/^(ltr|top|bottom)$/i.test(t)?t.toLowerCase():"rtl"}function c(){var t=9007199254740991;return[{range:0,time:-t,width:t,height:0},{range:t,time:t,width:0,height:0}]}function l(t){t.ltr=c(),t.rtl=c(),t.top=c(),t.bottom=c()}function f(){return void 0!==window.performance&&window.performance.now?window.performance.now():Date.now()}function p(t){var e=this,i=this.media?this.media.currentTime:f()/1e3;function n(t,n){if("top"===n.mode||"bottom"===n.mode)return i-t.time<e._.duration;var s=(e._.width+t.width)*(i-t.time)/e._.duration;if(t.width>s)return!0;var r=e._.duration+t.time-i,h=e._.width+n.width,o=e.media?n.time:n._utc,a=h*(i-o)/e._.duration,d=e._.width-a;return r>e._.duration*d/(e._.width+n.width)}for(var s=this._.space[t.mode],r=0,h=0,o=1;o<s.length;o++){var a=s[o],d=t.height;if("top"!==t.mode&&"bottom"!==t.mode||(d+=a.height),a.range-a.height-s[r].range>=d){h=o;break}n(a,t)&&(r=o)}var u=s[r].range,m={range:u+t.height,time:this.media?t.time:t._utc,width:t.width,height:t.height};return s.splice(r+1,h-r-1,m),"bottom"===t.mode?this._.height-t.height-u%this._.height:u%(this._.height-t.height)}function g(){if(!this._.visible||!this._.paused)return this;if(this._.paused=!1,this.media)for(var t=0;t<this._.runningList.length;t++){var e=this._.runningList[t];e._utc=f()/1e3-(this.media.currentTime-e.time)}var i=this,n=function(t,e,i,n){return function(s){t(this._.stage);var r=(s||f())/1e3,h=this.media?this.media.currentTime:r,o=this.media?this.media.playbackRate:1,a=null,d=0,u=0;for(u=this._.runningList.length-1;u>=0;u--)a=this._.runningList[u],h-(d=this.media?a.time:a._utc)>this._.duration&&(n(this._.stage,a),this._.runningList.splice(u,1));for(var m=[];this._.position<this.comments.length&&(a=this.comments[this._.position],!((d=this.media?a.time:a._utc)>=h));)h-d>this._.duration||(this.media&&(a._utc=r-(this.media.currentTime-a.time)),m.push(a)),++this._.position;for(e(this._.stage,m),u=0;u<m.length;u++)(a=m[u]).y=p.call(this,a),this._.runningList.push(a);for(u=0;u<this._.runningList.length;u++){a=this._.runningList[u];var c=(this._.width+a.width)*(r-a._utc)*o/this._.duration;"ltr"===a.mode&&(a.x=c-a.width),"rtl"===a.mode&&(a.x=this._.width-c),"top"!==a.mode&&"bottom"!==a.mode||(a.x=this._.width-a.width>>1),i(this._.stage,a)}}}(this._.engine.framing.bind(this),this._.engine.setup.bind(this),this._.engine.render.bind(this),this._.engine.remove.bind(this));return this._.requestID=a((function t(e){n.call(i,e),i._.requestID=a(t)})),this}function _(){return!this._.visible||this._.paused||(this._.paused=!0,d(this._.requestID),this._.requestID=0),this}function v(){if(!this.media)return this;this.clear(),l(this._.space);var t=u(this.comments,"time",this.media.currentTime);return this._.position=Math.max(0,t-1),this}function w(t){t.play=g.bind(this),t.pause=_.bind(this),t.seeking=v.bind(this),this.media.addEventListener("play",t.play),this.media.addEventListener("pause",t.pause),this.media.addEventListener("playing",t.play),this.media.addEventListener("waiting",t.pause),this.media.addEventListener("seeking",t.seeking)}function y(t){this.media.removeEventListener("play",t.play),this.media.removeEventListener("pause",t.pause),this.media.removeEventListener("playing",t.play),this.media.removeEventListener("waiting",t.pause),this.media.removeEventListener("seeking",t.seeking),t.play=null,t.pause=null,t.seeking=null}function x(t){this._={},this.container=t.container||document.createElement("div"),this.media=t.media,this._.visible=!0,this.engine=(t.engine||"DOM").toLowerCase(),this._.engine="canvas"===this.engine?o:i,this._.requestID=0,this._.speed=Math.max(0,t.speed)||144,this._.duration=4,this.comments=t.comments||[],this.comments.sort((function(t,e){return t.time-e.time}));for(var e=0;e<this.comments.length;e++)this.comments[e].mode=m(this.comments[e].mode);return this._.runningList=[],this._.position=0,this._.paused=!0,this.media&&(this._.listener={},w.call(this,this._.listener)),this._.stage=this._.engine.init(this.container),this._.stage.style.cssText+="position:relative;pointer-events:none;",this.resize(),this.container.appendChild(this._.stage),this._.space={},l(this._.space),this.media&&this.media.paused||(v.call(this),g.call(this)),this}function b(){if(!this.container)return this;for(var t in _.call(this),this.clear(),this.container.removeChild(this._.stage),this.media&&y.call(this,this._.listener),this)Object.prototype.hasOwnProperty.call(this,t)&&(this[t]=null);return this}var L=["mode","time","text","render","style"];function T(t){if(!t||"[object Object]"!==Object.prototype.toString.call(t))return this;for(var e={},i=0;i<L.length;i++)void 0!==t[L[i]]&&(e[L[i]]=t[L[i]]);if(e.text=(e.text||"").toString(),e.mode=m(e.mode),e._utc=f()/1e3,this.media){var n=0;void 0===e.time?(e.time=this.media.currentTime,n=this._.position):(n=u(this.comments,"time",e.time))<this._.position&&(this._.position+=1),this.comments.splice(n,0,e)}else this.comments.push(e);return this}function E(){return this._.visible?this:(this._.visible=!0,this.media&&this.media.paused||(v.call(this),g.call(this)),this)}function C(){return this._.visible?(_.call(this),this.clear(),this._.visible=!1,this):this}function k(){return this._.engine.clear(this._.stage,this._.runningList),this._.runningList=[],this}function z(){return this._.width=this.container.offsetWidth,this._.height=this.container.offsetHeight,this._.engine.resize(this._.stage,this._.width,this._.height),this._.duration=this._.width/this._.speed,this}var D={get:function(){return this._.speed},set:function(t){return"number"!=typeof t||isNaN(t)||!isFinite(t)||t<=0?this._.speed:(this._.speed=t,this._.width&&(this._.duration=this._.width/t),t)}};function M(t){t&&x.call(this,t)}return M.prototype.destroy=function(){return b.call(this)},M.prototype.emit=function(t){return T.call(this,t)},M.prototype.show=function(){return E.call(this)},M.prototype.hide=function(){return C.call(this)},M.prototype.clear=function(){return k.call(this)},M.prototype.resize=function(){return z.call(this)},Object.defineProperty(M.prototype,"speed",D),M})();
    /* eslint-enable */

    let blockRulesCache = { key: null, rules: null };

    function parseBlockLines(text) {
        return String(text || '')
            .split(/\r?\n/)
            .map((s) => s.trim())
            .filter((s) => s.length > 0 && !s.startsWith('#'));
    }

    // 关键词规则：默认按普通文本包含匹配；/正则/flags 或 re:正则 才按正则匹配
    function getBlockRules() {
        const key = [
            settings.blockKeywords,
            settings.blockUsers,
            settings.blockColors,
            settings.blockEnableKeywords,
            settings.blockEnableUsers,
            settings.blockEnableColors,
        ].join('\u0001');
        if (blockRulesCache.key === key) {
            return blockRulesCache.rules;
        }
        const keywords = [];
        if (settings.blockEnableKeywords === 1) {
            for (const line of parseBlockLines(settings.blockKeywords)) {
                const m = line.match(/^\/(.+)\/([gimsuy]*)$/);
                if (m) {
                    try {
                        keywords.push({ re: new RegExp(m[1], m[2].replace(/g/g, '')), sub: null, raw: line });
                        continue;
                    } catch (err) {
                        showDebugInfo(`屏蔽正则无效，已按普通文本处理: ${line}`);
                    }
                } else if (line.startsWith('re:')) {
                    try {
                        keywords.push({ re: new RegExp(line.slice(3)), sub: null, raw: line });
                        continue;
                    } catch (err) {
                        showDebugInfo(`屏蔽正则无效，已按普通文本处理: ${line}`);
                    }
                }
                keywords.push({ re: null, sub: line, raw: line });
            }
        }
        const users = settings.blockEnableUsers === 1 ? parseBlockLines(settings.blockUsers) : [];
        const colors = [];
        if (settings.blockEnableColors === 1) {
            for (const c of String(settings.blockColors || '').split(/[\s,;，]+/)) {
                const t = c.trim().replace(/^#/, '').toLowerCase();
                if (/^[0-9a-f]{6}$/.test(t)) {
                    colors.push(t);
                }
            }
        }
        const rules = { keywords, users, colors };
        blockRulesCache = { key, rules };
        return rules;
    }

    // dandanplay 弹幕 p 字段: time,mode,color,user（御坂网络会把来源写进 user，如 [BiliBili]xxx）
    function parseCommentMeta(comment) {
        const parts = String((comment && comment.p) || '').split(',');
        const colorValue = parseInt(parts[2], 10) || 0;
        return {
            time: parseFloat(parts[0]) || 0,
            modeId: parseInt(parts[1], 10) || 1,
            color: colorValue.toString(16).padStart(6, '0'),
            user: parts.length > 3 ? parts[parts.length - 1] : '',
        };
    }

    /** 按屏蔽规则过滤原始弹幕，返回 {comments, blocked} */
    function shieldFilter(comments) {
        const { keywords, users, colors } = getBlockRules();
        if (keywords.length === 0 && users.length === 0 && colors.length === 0) {
            return { comments, blocked: 0 };
        }
        const result = [];
        let blocked = 0;
        for (const comment of comments) {
            const text = comment.m || '';
            const meta = parseCommentMeta(comment);
            let hit = false;
            for (const rule of keywords) {
                if (rule.re) {
                    rule.re.lastIndex = 0;
                    if (rule.re.test(text) || rule.re.test(meta.user)) {
                        hit = true;
                        break;
                    }
                } else if (text.includes(rule.sub) || meta.user.includes(rule.sub)) {
                    hit = true;
                    break;
                }
            }
            if (!hit) {
                for (const u of users) {
                    if (meta.user.includes(u)) {
                        hit = true;
                        break;
                    }
                }
            }
            if (!hit && colors.length > 0 && colors.includes(meta.color)) {
                hit = true;
            }
            if (hit) {
                blocked++;
            } else {
                result.push(comment);
            }
        }
        return { comments: result, blocked };
    }

    // ---------- 相似弹幕合并 ----------
    function similarityPercentage(a, b) {
        if (a === b) {
            return 100;
        }
        if (!a || !b) {
            return 0;
        }
        if (a.length > b.length) {
            const t = a;
            a = b;
            b = t;
        }
        let previousRow = Array.from({ length: a.length + 1 }, (_, i) => i);
        let currentRow = Array(a.length + 1);
        for (let j = 1; j <= b.length; j++) {
            currentRow[0] = j;
            for (let i = 1; i <= a.length; i++) {
                const substitutionCost = a[i - 1] === b[j - 1] ? 0 : 1;
                currentRow[i] = Math.min(previousRow[i - 1] + substitutionCost, previousRow[i] + 1, currentRow[i - 1] + 1);
            }
            const tmp = previousRow;
            previousRow = currentRow;
            currentRow = tmp;
        }
        const distance = previousRow[a.length];
        const maxLength = Math.max(a.length, b.length);
        return Math.max(0, 100 - (distance / maxLength) * 100);
    }

    function mergeSimilarDanmaku(comments, threshold, timeWindow) {
        if (!comments || comments.length < 2) {
            return comments;
        }
        const sorted = comments.slice().sort((x, y) => x.time - y.time);
        const consumed = new Array(sorted.length).fill(false);
        const merged = [];
        for (let i = 0; i < sorted.length; i++) {
            if (consumed[i]) {
                continue;
            }
            const base = Object.assign({}, sorted[i]);
            let count = 1;
            for (let j = i + 1; j < sorted.length; j++) {
                if (consumed[j]) {
                    continue;
                }
                if (sorted[j].time - sorted[i].time > timeWindow) {
                    break;
                }
                if (sorted[j].mode !== sorted[i].mode) {
                    continue;
                }
                // 编辑距离至少是长度差，相似度上限为 短/长；够不到阈值就不必算编辑距离
                const la = base.text.length;
                const lb = sorted[j].text.length;
                if (base.text !== sorted[j].text && (Math.min(la, lb) / Math.max(la, lb)) * 100 < threshold) {
                    continue;
                }
                if (similarityPercentage(base.text, sorted[j].text) >= threshold) {
                    consumed[j] = true;
                    count++;
                }
            }
            if (count > 1) {
                base.text = `${base.text} [x${count}]`;
            }
            merged.push(base);
        }
        return merged;
    }

    function maybeMergeSimilar(comments) {
        if (settings.mergeSimilar !== 1) {
            return comments;
        }
        const threshold = Math.min(100, Math.max(50, settings.mergeThreshold || 85));
        try {
            return mergeSimilarDanmaku(comments, threshold, 2);
        } catch (err) {
            showDebugInfo(`相似弹幕合并失败: ${err.message}`);
            return comments;
        }
    }

    // 清理弹幕正文：御坂网络会把 B 站点赞数拼在正文尾部（“开饭开饭 🤍 28”），这里去掉它
    function cleanDanmakuText(text) {
        const raw = String(text ?? '');
        if (settings.stripLikeSuffix !== 1) {
            return raw;
        }
        const cleaned = raw.replace(/\s*[🤍❤♥💛💙💚💜🖤🧡]️?\s*\d+\s*$/u, '').trim();
        return cleaned.length > 0 ? cleaned : raw;
    }

    // The video clock schedules messages, but can stay unchanged over several paints.
    // Advance horizontal motion on the document's animation timeline between media events.
    function createMotionClock(media) {
        const events = new AbortController();
        const frameNow = () => document.timeline?.currentTime ?? performance.now();
        const listen = (target, type, listener) => target.addEventListener(type, listener, {signal:events.signal});
        const maxObservationGap = 150; // ms without a media clock update before assuming a stall
        let rate = media.playbackRate;
        let waiting = media.readyState < 3;
        let previousFrame, lastObservation, observationFrame, position, driftRate;

        function anchor(now = frameNow()) {
            previousFrame = observationFrame = now;
            position = lastObservation = media.currentTime;
            driftRate = 0;
        }
        function sample() {
            const now = frameNow();
            const elapsed = (now - previousFrame) / 1000;
            const reported = media.currentTime;
            const sinceObservation = now - observationFrame;
            previousFrame = now;
            if (media.paused || waiting || media.seeking || media.ended || document.hidden || elapsed < 0 || elapsed > 0.25) {
                anchor(now);
            } else if (sinceObservation > maxObservationGap) {
                // Some playback pipelines stop advancing before they notify us of buffering.
                // Hold position until playback resumes, then discard elapsed stall time.
                if (reported !== lastObservation) anchor(now);
            } else {
                const next = position + elapsed * (rate + driftRate);
                const error = reported - next;
                const scale = Math.max(1, Math.abs(rate));
                if (Math.abs(error) > 0.25 * scale) {
                    anchor(now);
                } else {
                    position = next;
                    if (reported !== lastObservation) {
                        // A persistent clock difference should converge gradually. Ignore the
                        // uncertainty of a normal media tick and keep corrections within 5%.
                        const drift = Math.max(0, Math.abs(error) - 0.06 * scale);
                        driftRate = Math.sign(error) * Math.min(drift, 0.05 * Math.abs(rate));
                        lastObservation = reported;
                        observationFrame = now;
                    }
                }
            }
            return position;
        }

        anchor();
        for (const type of ['pause','seeking','seeked','ended','emptied'])
            listen(media,type,() => anchor());
        listen(media,'waiting',() => { waiting = true; anchor(); });
        listen(media,'playing',() => { waiting = false; anchor(); });
        listen(media,'play',() => { waiting = media.readyState < 3; anchor(); });
        listen(media,'ratechange',() => { sample(); rate = media.playbackRate; driftRate = 0; });
        listen(document,'visibilitychange',() => anchor());
        return {sample, dispose:() => events.abort()};
    }

    function buildPatchedDanmakuClass(DanmakuClass) {
        if (!DanmakuClass || DanmakuClass.__edePatched) {
            return DanmakuClass;
        }
        const OrigDanmaku = DanmakuClass;

        class SeekingPatched extends OrigDanmaku {
            constructor(opts) {
                super(opts);
                if (!this.media || !this.comments || !this._) {
                    return;
                }
                const self = this;
                this._patchedSeekingTimer = null;
                this._patchedSeekingHandler = function () {
                    self._patchedSeekingTimer = null;
                    if (!self.media || !self.comments || !self._) {
                        return;
                    }
                    // 下界二分：没有匹配项时停在末尾，避免重扫历史弹幕
                    const targetTime = self.media.currentTime - (self._.duration || 4);
                    let low = 0;
                    let high = self.comments.length;
                    while (low < high) {
                        const mid = low + Math.floor((high - low) / 2);
                        if (self.comments[mid].time < targetTime) {
                            low = mid + 1;
                        } else {
                            high = mid;
                        }
                    }
                    self._.position = low;
                };
                this._patchedSeekingWrapper = function () {
                    if (self._patchedSeekingTimer !== null) {
                        clearTimeout(self._patchedSeekingTimer);
                    }
                    self._patchedSeekingTimer = setTimeout(self._patchedSeekingHandler, 0);
                };
                this.media.addEventListener('seeking', this._patchedSeekingWrapper);
            }

            destroy() {
                clearTimeout(this._patchedSeekingTimer);
                this._patchedSeekingTimer = null;
                if (this.media && this._patchedSeekingWrapper) {
                    this.media.removeEventListener('seeking', this._patchedSeekingWrapper);
                    this._patchedSeekingWrapper = null;
                    this._patchedSeekingHandler = null;
                }
                return super.destroy();
            }
        }

        class TimePatched extends SeekingPatched {
            constructor(opts) {
                super(opts);
                if (
                    !this.media ||
                    typeof this._?.engine?.render !== 'function' ||
                    typeof this._?.listener?.pause !== 'function' ||
                    typeof this._?.listener?.play !== 'function'
                ) {
                    return;
                }
                this._motionClock = createMotionClock(this.media);
                const renderer = this._.engine.render;
                const framing = this._.engine.framing;
                let position = this.media.currentTime;
                const running = !this._.paused;
                // 只重启本实例的帧循环，不发事件、不清空弹幕
                if (running) {
                    this._.listener.pause();
                }
                this._.engine = Object.assign({}, this._.engine, {
                    framing: stage => {
                        position = this._motionClock.sample();
                        framing.call(this, stage);
                    },
                    render: (stage, comment) => {
                        if (comment.mode === 'rtl' || comment.mode === 'ltr') {
                            const distance = ((this._.width + comment.width) * (position - comment.time)) / this._.duration;
                            comment.x = comment.mode === 'rtl' ? this._.width - distance : distance - comment.width;
                        }
                        renderer.call(this, stage, comment);
                    },
                });
                if (running) {
                    this._.listener.play();
                }
            }

            destroy() {
                this._motionClock?.dispose();
                return super.destroy();
            }
        }

        TimePatched.__edePatched = true;
        return TimePatched;
    }

    function preProcessDanmaku(all_cmts, containerWidth, containerHeight) {
        const { fontSize, fontOptions, fontFamily, speed, heightRatio, danmakuFilter, danmakuModeFilter, danmakuDensityLimit, curEpOffset } = settings;

        // v2：先按屏蔽规则过滤原始弹幕（关键词 / 正则 / 发送者 / 颜色）
        const shieldResult = shieldFilter(all_cmts);
        all_cmts = shieldResult.comments;
        settings.lastBlocked = shieldResult.blocked;

        // 来源过滤规则
        // v2：来源标签大小写不敏感——御坂网络写的是小写 [bilibili]/[gamer]，
        //     旧代码用 startsWith('[BiliBili]') 判断，指向御坂网络时过滤开关其实一直没生效
        const disableBilibili = (danmakuFilter & 1) === 1;
        const disableGamer = (danmakuFilter & 2) === 2;
        const disableDandan = (danmakuFilter & 4) === 4;
        const disableOther = (danmakuFilter & 8) === 8;

        const dandanRegex = disableDandan ? /^(?!\[)|^.{0,3}\]/ : null;
        const otherRegex = disableOther ? /^\[(?!(bilibili|gamer)).{3,}\]/i : null;

        // 模式过滤规则
        let enabledModes = new Set([1, 4, 5, 6]);
        if ((danmakuModeFilter & 1) === 1) enabledModes.delete(4); // bottom
        if ((danmakuModeFilter & 2) === 2) enabledModes.delete(5); // top
        if ((danmakuModeFilter & 4) === 4) {
            enabledModes.delete(1);
            enabledModes.delete(6);
        } // rtl & ltr

        // 密度过滤参数
        const shouldFilterDensity = danmakuDensityLimit > 0;
        const duration = Math.ceil(containerWidth / speed);
        const lines = Math.floor((containerHeight * heightRatio - 18) / fontSize) - 1;
        const scrollLimit = (9 - danmakuDensityLimit * 2) * lines;
        const verticalLimit = lines - 1 > 0 ? lines - 1 : 1;

        // 初始化状态变量和结果数组
        const uniqueMap = new Map();
        const timeBuckets = {}; // 滚动弹幕计数桶
        const verticalTimeBuckets = {}; // 顶部/底部弹幕计数桶
        const resultComments = [];

        for (const comment of all_cmts) {
            // 去重
            // p format: time,modeId,colorValue,user
            const pWithoutUser = comment.p.substring(0, comment.p.lastIndexOf(','));
            const uniqueKey = pWithoutUser + comment.m;
            if (uniqueMap.has(uniqueKey)) {
                continue;
            }
            uniqueMap.set(uniqueKey, true);

            // 解析数据
            const parts = comment.p.split(',');
            const time = parseFloat(parts[0]);
            const modeId = parseInt(parts[1], 10);
            const user = parts[3];

            // 来源过滤（v2：小写来源标签同样能匹配）
            const userLower = String(user || '').toLowerCase();
            if (
                (disableBilibili && userLower.startsWith('[bilibili]')) ||
                (disableGamer && userLower.startsWith('[gamer]')) ||
                (dandanRegex && dandanRegex.test(user)) ||
                (otherRegex && otherRegex.test(user))
            ) {
                continue;
            }

            // 模式过滤
            if (!enabledModes.has(modeId)) {
                continue;
            }

            // 密度过滤
            if (shouldFilterDensity) {
                const timeIndex = Math.ceil(time / duration);
                const isVertical = modeId === 4 || modeId === 5;

                if (isVertical) {
                    verticalTimeBuckets[timeIndex] = (verticalTimeBuckets[timeIndex] || 0) + 1;
                    if (verticalTimeBuckets[timeIndex] > verticalLimit) {
                        continue;
                    }
                } else {
                    timeBuckets[timeIndex] = (timeBuckets[timeIndex] || 0) + 1;
                    if (timeBuckets[timeIndex] > scrollLimit) {
                        continue;
                    }
                }
            }

            // 格式转换
            const mode = { 1: 'rtl', 4: 'bottom', 5: 'top', 6: 'ltr' }[modeId];
            const colorValue = parseInt(parts[2], 10);
            const color = colorValue.toString(16).padStart(6, '0');

            resultComments.push({
                text: cleanDanmakuText(comment.m),
                mode,
                time: time + curEpOffset,
                style: {
                    font: `${fontOptions} ${fontSize}px ${fontFamily}`,
                    fillStyle: `#${color}`,
                    strokeStyle: color === '000000' ? '#fff' : '#000',
                    lineWidth: 2.0,
                },
            });
        }

        return maybeMergeSimilar(resultComments);
    }

    const widthCache = new Map();
    let canvasContext;
    function calculateDanmakuWidth(text, font) {
        if (widthCache.has(text)) {
            return widthCache.get(text);
        }

        canvasContext ??= document.createElement('canvas').getContext('2d');
        canvasContext.font = font;
        const width = canvasContext.measureText(text).width;

        widthCache.set(text, width);
        return width;
    }

    function filterOverlappedScrollDanmaku(sortedScrollDanmaku, containerWidth, containerHeight) {
        const { speed, fontSize, fontOptions, fontFamily, heightRatio } = settings;

        if (!sortedScrollDanmaku || sortedScrollDanmaku.length === 0) {
            return [];
        }

        const fontStyle = `${fontOptions} ${fontSize}px ${fontFamily}`;

        const trackCount = Math.floor((containerHeight * heightRatio - 18) / fontSize) - 1;
        if (trackCount <= 0) return [];

        const duration = Math.ceil(containerWidth / speed);

        const tracksReleaseTimes = new Array(trackCount).fill(0);
        const filteredList = [];

        for (const danmaku of sortedScrollDanmaku) {
            // 预计算弹幕自身属性
            const danmakuWidth = calculateDanmakuWidth(danmaku.text, fontStyle);
            const actualSpeed = (containerWidth + danmakuWidth) / duration;

            // 弹幕自身进入屏幕所需时间
            const timeToEnter = danmakuWidth / actualSpeed;

            // 寻找可用轨道
            for (let i = 0; i < tracksReleaseTimes.length; i++) {
                // 检查该轨道是否在弹幕需要出现时已经空闲
                if (danmaku.time >= tracksReleaseTimes[i]) {
                    // 分配成功
                    filteredList.push(danmaku);

                    // 更新该轨道的下一次可用时间
                    tracksReleaseTimes[i] = danmaku.time + timeToEnter;

                    break;
                }
            }
        }

        return filteredList;
    }

    function filterOverlappedFixedDanmaku(sortedFixedDanmaku, containerWidth, containerHeight) {
        const { speed, fontSize, heightRatio } = settings;

        const trackCount = Math.floor((containerHeight * heightRatio - 18) / fontSize) - 1;

        if (!sortedFixedDanmaku || sortedFixedDanmaku.length === 0 || trackCount <= 0) {
            return [];
        }

        const duration = Math.ceil(containerWidth / speed);

        const tracksReleaseTimes = new Array(trackCount).fill(0);
        const filteredList = [];

        for (const danmaku of sortedFixedDanmaku) {
            for (let i = 0; i < tracksReleaseTimes.length; i++) {
                // 检查轨道在该弹幕需要出现时，是否已经空闲
                if (danmaku.time >= tracksReleaseTimes[i]) {
                    // 分配成功
                    filteredList.push(danmaku);

                    // 更新轨道的释放时间
                    tracksReleaseTimes[i] = danmaku.time + duration;

                    break;
                }
            }
        }

        return filteredList;
    }

    function antiOverlapFilter(allDanmaku, containerWidth, containerHeight) {
        const sortedDanmaku = allDanmaku.sort((a, b) => a.time - b.time);

        // 按类型对弹幕进行分类
        const segregatedDanmaku = {
            rtl: [],
            ltr: [],
            top: [],
            bottom: [],
        };
        for (const d of sortedDanmaku) {
            if (segregatedDanmaku[d.mode]) {
                segregatedDanmaku[d.mode].push(d);
            }
        }

        // 处理滚动弹幕
        let rtlResults = [];
        if (segregatedDanmaku.rtl.length > 0) {
            rtlResults = filterOverlappedScrollDanmaku(segregatedDanmaku.rtl, containerWidth, containerHeight);
        }
        let ltrResults = [];
        if (segregatedDanmaku.ltr.length > 0) {
            ltrResults = filterOverlappedScrollDanmaku(segregatedDanmaku.ltr, containerWidth, containerHeight);
        }

        // 处理顶部弹幕
        let topResults = [];
        if (segregatedDanmaku.top.length > 0) {
            topResults = filterOverlappedFixedDanmaku(segregatedDanmaku.top, containerWidth, containerHeight);
        }

        // 处理底部弹幕
        let bottomResults = [];
        if (segregatedDanmaku.bottom.length > 0) {
            bottomResults = filterOverlappedFixedDanmaku(segregatedDanmaku.bottom, containerWidth, containerHeight);
        }

        return [...rtlResults, ...ltrResults, ...topResults, ...bottomResults].sort((a, b) => a.time - b.time);
    }


    let settings;
    let engine;
    let canvasLayer;
    let resizeObserver;
    const Engine = buildPatchedDanmakuClass(EmbeddedDanmaku);

    function showDebugInfo(message) {
        if (localStorage.getItem('logSwitch') === '1') console.debug('[Danmaku]', message);
    }

    function clear() {
        resizeObserver?.disconnect();
        resizeObserver = undefined;
        engine?.destroy();
        engine = undefined;
        canvasLayer?.remove();
        canvasLayer = undefined;
        widthCache.clear();
    }

    function draw(video, raw, options) {
        clear();
        if (!video || !raw.length) return;
        settings = options;
        const parent = document.fullscreenElement || video.closest('.videoPlayerContainer') || document.body;
        if (parent === video) return;
        canvasLayer = document.createElement('div');
        canvasLayer.id = 'danmakuWrapper';
        canvasLayer.setAttribute('aria-hidden', 'true');
        canvasLayer.style.cssText = 'position:fixed;overflow:hidden;pointer-events:none;z-index:4;';
        canvasLayer.style.opacity = String(options.opacity);
        parent.append(canvasLayer);

        const layer = canvasLayer;
        const layout = () => {
            if (layer !== canvasLayer || !layer.isConnected) return;
            const rect = video.getBoundingClientRect();
            Object.assign(canvasLayer.style, {
                top: rect.top + 'px', left: rect.left + 'px',
                width: rect.width + 'px', height: Math.max(1, rect.height * options.heightRatio) + 'px'
            });
            engine?.resize();
        };
        layout();
        const rect = video.getBoundingClientRect();
        const valid = raw.filter(c => typeof c?.p === 'string' && typeof c.m === 'string' && Number.isFinite(parseFloat(c.p)));
        let comments = preProcessDanmaku(valid, rect.width, rect.height);
        if (options.useAnitOverlap) comments = antiOverlapFilter(comments, rect.width, rect.height);
        engine = new Engine({container:canvasLayer, media:video, comments, engine:'canvas', speed:options.speed});
        engine._patchedSeekingHandler?.();
        resizeObserver = new ResizeObserver(layout);
        resizeObserver.observe(video);
    }

    window.JellyfinDanmakuRenderer = {draw, clear};
})();
