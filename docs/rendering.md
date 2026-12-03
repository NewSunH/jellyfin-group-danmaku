# 网页弹幕的顿挫从哪里查

本项目打包的 Izumiko 1.62.0 已使用 Canvas。外部弹幕保留这套渲染作为对照。群友弹幕使用浏览器平移动画，并按视频播放位置在暂停、拖动和倍速时校准。两个实现的表现在同一设备上才有比较意义。[Izumiko 源码](https://github.com/Izumiko/jellyfin-danmaku/blob/jellyfin/ede.js)

| 播放时看到的现象 | 可以验证的原因 | 怎样区分 |
| --- | --- | --- |
| 文字匀速横移时周期性停顿 | 相邻显示帧的间隔不均，平均帧率仍可能很高 | 在同一时间段记录帧间隔 P95、P99 和长帧出现的位置。对照 Performance 时间轴里的脚本、布局、绘制和合成事件。[优酷弹幕引擎团队的实战记录](https://developer.aliyun.com/article/829886) |
| 高密度时才抖，或者打开特效 ASS 后加重 | 弹幕和字幕同时消耗绘制时间，也可能是视频切换到烧录转码 | 对同一段交叉开关弹幕和 ASS，记录 Jellyfin 播放信息中的直放或转码状态。分别观察网页未呈现的帧和视频掉帧数。[Chrome 帧分析](https://developer.chrome.com/docs/devtools/performance/reference#frame) · [视频掉帧计数](https://developer.mozilla.org/en-US/docs/Web/API/VideoPlaybackQuality/droppedVideoFrames) |
| 24 fps 片源上的文字像随影片一起“跳格” | 用每个视频帧驱动横移，会把动画更新频率限制在片源帧率 | 用播放时间校准弹幕位置，让屏幕刷新驱动平移；在同机同片上比较。[Chrome 对视频帧回调的说明](https://web.dev/articles/requestvideoframecallback-rvfc) |
| 文字移动连续，但密集句子互相追赶 | 弹幕速度、轨道分配和密度策略影响阅读 | 固定字号、速度、显示区域、每秒进入条数以及实际显示条数，再比较重叠和追尾。B 站的早期技术分享讨论了 CSS 与 Canvas 各自在不同浏览器下的代价。[B 站在 W3C 的技术分享，第 11 页](https://www.w3.org/2019/03/23-chinese-web-zhaoxin-bilibili.pdf#page=11) |

## 复测方法

1. 在常用设备上固定同一浏览器、显示刷新率、窗口尺寸、片源和一分钟时间段。记录硬件加速和 Jellyfin 播放方式。
2. 使用同一批带时间戳的弹幕，分别录制四次：基线、只开弹幕、只开 ASS、同时打开。控制弹幕数量和密度，每个条件至少重复三次。
3. 记录动画帧间隔分布、长帧处的 Performance 火焰图，以及起止时视频元素 `getVideoPlaybackQuality().droppedVideoFrames` 的差值。帧率和实际显示条数一起报告。
4. 延迟集中在文字栅格化时试验字形缓存；集中在逐帧整画布重绘时用同一批文字比较合成动画。无头浏览器适合验证功能，流畅度结论需要在实际播放设备上取得。
