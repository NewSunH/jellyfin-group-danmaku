# Jellyfin Group Danmaku

给 Jellyfin Web 加上滚动弹幕。管理员在服务器安装一次，群成员登录自己的 Jellyfin 账号就能在播放时间轴上留言，其他成员以后播放同一版本时会看到。网页同时保留 Izumiko 的外部弹幕匹配、屏蔽、密度和时间偏移设置。

## 安装

1. 在 Jellyfin 管理控制台打开 **插件 → 存储库 → 添加**。名称可填 `Group Danmaku`，地址填下方的仓库清单地址。
2. 回到插件目录安装由 **NewSunH** 发布的 **Danmaku**，重启 Jellyfin，并确认插件状态为 **Active**。
3. 打开 **控制台 → 插件 → Danmaku**，勾选群成员并保存。初始成员列表为空，管理员本人也需要勾选才能观看和发送群弹幕。
4. 刷新服务器提供的 Jellyfin 网页，播放一部有权观看的影片，显示控制栏，点击 **群弹幕** 输入文字。用另一个已勾选账号重新打开同一版本，在相同时间点可以看到这条弹幕。

```text
https://github.com/NewSunH/jellyfin-group-danmaku/releases/latest/download/manifest.json
```

当前发行目标为 Jellyfin **12.4** 和 .NET **10**。其他版本的支持情况见各发行包的 `targetAbi`。前端脚本随 DLL 从当前 Jellyfin 服务器加载；原生电视播放器需要单独的客户端实现。若此前通过油猴或反向代理加载 Izumiko，请先停用那份脚本，以免同一播放器加载两次。[发行记录](https://github.com/NewSunH/jellyfin-group-danmaku/releases)

## 弹幕来源和保存位置

- **群内弹幕**使用一个长期存在的成员列表，按媒体条目、剪辑版本和播放时间保存。读取、投稿都需要当前账号同时具有群成员资格和影片访问权限。内容位于 Jellyfin 数据目录的 `danmaku-group/`。可随数据目录一起备份。本版支持异步回放，重新打开影片会加载最新投稿。
- **本地 XML** 默认从可选的 `cxfksword/jellyfin-plugin-danmu` 读取。该插件负责匹配和下载 XML；只有群内投稿需求时，安装本项目即可。[XML 下载插件](https://github.com/cxfksword/jellyfin-plugin-danmu)
- **外部弹幕**可在网页弹幕设置中关闭「使用本地 XML 弹幕」，再配置可访问的弹幕 API 和按需使用的 CORS 代理。开启在线匹配后，片名等匹配信息会发往所选服务。上游原有设置可能保存在浏览器中。群内留言始终走当前服务器的群组接口。

## 构建

在仓库根目录用 .NET 10 SDK 和 Python 3 执行：

```sh
dotnet publish src/Jellyfin.Plugin.Danmaku/Jellyfin.Plugin.Danmaku.csproj -c Release -o artifacts/publish
python3 scripts/package.py zip artifacts/publish artifacts/dist
```

CI 从 ZIP 安装插件，启动目标版本的官方 Jellyfin 镜像，检查插件状态、网页入口、配置页、群组权限和留言读写。在装有 Docker、Node、Python 3、curl 和 unzip 的机器上可以运行 `bash scripts/smoke.sh artifacts/dist/Danmaku_0.1.0.0.zip` 复现。[验证工作流](.github/actions/verify/action.yml)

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
