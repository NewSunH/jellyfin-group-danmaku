using MediaBrowser.Common.Configuration;
using MediaBrowser.Common.Plugins;
using MediaBrowser.Controller;
using MediaBrowser.Controller.Plugins;
using MediaBrowser.Model.Plugins;
using MediaBrowser.Model.Serialization;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.DependencyInjection;

namespace Jellyfin.Plugin.Danmaku;

public sealed class Plugin : BasePlugin<DanmakuConfiguration>, IHasWebPages
{
    internal static Plugin? Instance { get; private set; }

    public Plugin(IApplicationPaths paths, IXmlSerializer serializer) : base(paths, serializer)
    {
        Instance = this;
    }

    public override Guid Id => new("eacf6d84-f801-414b-b699-10aa9c6d72e4");

    public override string Name => "Danmaku";

    public override string Description => "在 Jellyfin Web 播放器显示弹幕，支持站内投稿、按媒体元数据自动匹配和管理员指定来源。";

    public IEnumerable<PluginPageInfo> GetPages() =>
        [new PluginPageInfo { Name = Name, EmbeddedResourcePath = "Danmaku.groupConfig.html" }];
}

public sealed class ServiceRegistration : IPluginServiceRegistrator
{
    public void RegisterServices(IServiceCollection serviceCollection, IServerApplicationHost applicationHost)
    {
        serviceCollection.AddSingleton<ClientScript>();
        serviceCollection.AddSingleton<DanmakuSettingsStore>();
        serviceCollection.AddSingleton<IStartupFilter, WebClientStartupFilter>();
    }
}
