# Jellyfin Group Danmaku

给 Jellyfin Web 加上滚动弹幕。管理员在服务器安装一次，群成员登录自己的 Jellyfin 账号就能在播放时间轴上留言，其他成员以后播放同一版本时会看到。同一个播放面板可以切换弹幕来源、调节外观、屏蔽内容或发送站内弹幕。

## 安装

1. 在 Jellyfin 管理控制台打开 **插件 → 存储库 → 添加**。名称可填 `Group Danmaku`，地址填下方的仓库清单地址。
2. 回到插件目录安装由 **NewSunH** 发布的 **Danmaku**，重启 Jellyfin，并确认插件状态为 **Active**。
3. 新安装默认允许所有已登录、可观看相应影片的账号使用站内弹幕。需要限制成员时，打开 **控制台 → 插件 → Danmaku → 站内成员**，选择名单策略，勾选账号并保存。
4. 刷新 Jellyfin Web 并播放一部影片，打开播放控制栏的 **弹幕**，在“发送站内弹幕”下输入文字。其他具有权限的账号播放同一版本时会在相同时间看到留言。

```text
https://github.com/NewSunH/jellyfin-group-danmaku/releases/latest/download/manifest.json
```

当前发行目标为 Jellyfin **12.4** 和 .NET **10**。其他版本的支持情况见各发行包的 `targetAbi`。前端脚本随 DLL 从当前 Jellyfin 服务器加载；原生电视播放器需要单独的客户端实现。若此前通过油猴或反向代理加载 Izumiko，请先停用那份脚本，以免同一播放器加载两次。[发行记录](https://github.com/NewSunH/jellyfin-group-danmaku/releases)

## 弹幕来源和保存位置

- **发送格式**可从包含红色的预设色中选择，也可用调色盘自选颜色。位置支持滚动、固定置顶和固定置底。站内弹幕比设置中的普通字号大 2px，使用粗体和黑色描边。只有自己发送的弹幕带橙色细框。点击发送或回车提交时读取当前播放位置，本次播放立即显示。网络重试沿用第一次发送的时间和编号。
- **站内成员策略**同时控制读和发。黑名单排除勾选的账号，留空时也允许将来新建的账号。白名单只允许勾选的账号，留空时所有账号都被排除。管理员可以全选或清空当前账号列表。切换并保存策略后，已有留言跟随新策略，媒体库本身的影片权限仍然生效。
- **站内留言**按媒体条目、剪辑版本和播放时间保存。内容位于 Jellyfin 数据目录的 `danmaku-group/`。可随数据目录一起备份。本版支持异步回放，重新打开影片会加载最新投稿。
- **播放模式**分为“站内和外部弹幕”“仅站内弹幕”和“关闭弹幕”。全站上限在插件管理页设置，每位观众可以在播放面板里进一步收紧，个人偏好保存在当前浏览器。仅站内模式跳过外部查找和本地 XML。全站关闭时隐藏播放入口，同时停止提供弹幕读写。
- **自动匹配**在插件管理页填写弹弹play或兼容服务的 API 地址。官方接口需要 App ID 和 App Secret。服务器为有影片权限的观众按媒体库片名、原名、年份、季集等信息查找，搜索会将匹配所需的片名等信息发给配置的服务。剧集应先正确刮削。可用候选有歧义时留给管理员选择。
- **指定来源**在插件管理页按片名搜索，选一部电影或某一集。可以查找候选，也可以填写兼容服务的节目编号或哔哩哔哩 CID，保存后对全站生效。“恢复自动匹配”可撤销指定。CID 是对应视频分 P 的编号。选择 CID 可独立于匹配服务使用。部分自托管服务会动态分配节目编号，请为这类服务持久化编号缓存。配置和绑定存放在 Jellyfin 数据目录的 `danmaku-sources/`，备份请按含凭据的数据处理。
- **本地 XML**可通过同服务器的 XML 插件提供。在允许外部弹幕、且匹配服务未配置、未匹配、候选有歧义或匹配结果没有留言时，播放器尝试读取现有 XML。[XML 下载插件](https://github.com/cxfksword/jellyfin-plugin-danmu)

从 0.2.0 或更早版本升级时，已保存的旧成员名单按白名单沿用，包括手动保存过的空名单。想让全员参与，可以改用空黑名单并保存。旧脚本在浏览器保存的显示偏好作为对应设置的默认值。原先的浏览器选源和 CORS 代理由管理员的服务配置、条目绑定接替；升级后请在插件管理页填写需要的来源。新投稿保存在当前 Jellyfin 站内。

## 中文字幕与界面语言

如果 ASS 在 mpv 正常、在 Jellyfin Web 出现方块，先解开随字幕提供的字体包。可以将所需字体放到服务器可读取的目录，在 **控制台 → 播放 → 转码 → 备用字体** 设置该目录并启用备用字体。Docker/Podman 部署要填写容器内路径。在浏览器重新打开影片，选择对应 ASS 轨道。Jellyfin Web 会预加载备用字体，目录总量上限为 20 MB。字体包较大时，可按实际字幕文字取子集并转为 WOFF2。新字幕含有额外字形时需要更新子集。[Jellyfin 字体配置](https://jellyfin.org/docs/general/administration/configuration/#fallback-fonts)

插件支持使用服务器环境变量 `DANMAKU_DEFAULT_WEB_CULTURE=zh-CN` 指定此 Jellyfin Web 的默认语言。修改后重启服务。已在客户端手动选择语言的用户可在 **设置 → 显示 → 显示语言** 选择简体中文。影片标题、简介的语言由媒体库的元数据语言/地区与刮削结果决定。

## 构建

在仓库根目录用 .NET 10 SDK 和 Python 3 执行：

```sh
dotnet publish src/Jellyfin.Plugin.Danmaku/Jellyfin.Plugin.Danmaku.csproj -c Release -o artifacts/publish
python3 scripts/package.py zip artifacts/publish artifacts/dist
```

CI 从 ZIP 安装插件，启动目标版本的官方 Jellyfin 镜像，检查插件状态、网页入口、配置页、三种模式、群组权限、自动匹配及手动覆盖。在装有 Docker、Node、Python 3、curl 和 unzip 的机器上可以运行 `bash scripts/smoke.sh artifacts/dist/Danmaku_0.3.3.0.zip` 复现。[验证工作流](.github/actions/verify/action.yml)

## 跟进 Jellyfin stable

每天 04:37 UTC（新加坡时间 12:37），Actions 向 Jellyfin 官方 GitHub 查询最新非预发布版本。有新版本时，工作流更新 NuGet 和官方容器的版本，在新镜像中运行兼容性测试。通过后，将改动推到版本分支并打开含比较链接的 Issue。维护者可检查播放体验后合并，更新插件版本，推送匹配的 `vX.Y.Z.W` 标签发布。发布工作流重新验证并生成带校验值的 ZIP 和安装清单。可以在 Actions 中手动运行稳定版检查。[稳定版跟踪](.github/workflows/stable.yml) · [发布工作流](.github/workflows/release.yml)

GitHub 会暂停连续 60 天没有仓库活动的公开仓库定时工作流。项目长期闲置后，可在 Actions 的 **Track Jellyfin stable** 页面重新启用并手动执行一次。[GitHub 定时工作流说明](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/disable-and-enable-workflows)

## 搭建隔离测试实例

仓库提供 rootless Podman Quadlet 模板。先创建当前用户的目录，再安装用户服务：

```sh
mkdir -p ~/.local/share/jellyfin-danmaku/{config,cache,media}
mkdir -p ~/.config/containers/systemd
cp deploy/jellyfin-danmaku.container ~/.config/containers/systemd/
systemctl --user daemon-reload
systemctl --user start jellyfin-danmaku
```

模板把 Web 端口绑定到 `127.0.0.1:18096`，合成测试片可放入 `media/`。远程使用时可通过 `ssh -L 18096:127.0.0.1:18096 <测试主机>` 连接，然后访问本机的 18096 端口。挂载已有媒体库时给容器使用只读卷；实际主机名、登录凭据和媒体文件由各自环境提供。

## 渲染调研与许可

顿挫的候选原因、相关技术文章及四组对照实验见[网页弹幕渲染笔记](docs/rendering.md)。新代码采用 [MIT 许可](LICENSE)，上游脚本和内嵌渲染器的版权声明保存在[第三方软件说明](THIRD_PARTY_NOTICES.md)。
