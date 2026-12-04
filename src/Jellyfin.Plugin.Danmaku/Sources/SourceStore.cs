using System.Text.Json;
using MediaBrowser.Common.Configuration;
using MediaBrowser.Controller;
using MediaBrowser.Controller.Plugins;
using Microsoft.Extensions.DependencyInjection;

namespace Jellyfin.Plugin.Danmaku.Sources;

public sealed class SourceRegistration : IPluginServiceRegistrator
{
    public void RegisterServices(IServiceCollection services, IServerApplicationHost applicationHost)
    {
        services.AddSingleton<SourceStore>();
        services.AddSingleton<SourceResolver>();
    }
}

// Custom services may put a token in their API root. Only administrators can
// read this setting. The official application secret never leaves this store.
public sealed record ProviderSettings(string BaseUrl = "", string AppId = "", string AppSecret = "")
{
    internal static bool ValidAddress(string address) => address.Length <= 2048 && Uri.TryCreate(address, UriKind.Absolute, out var uri)
        && uri.Scheme is "http" or "https" && uri.Host.Length > 0 && uri.Query.Length == 0
        && uri.Fragment.Length == 0 && uri.UserInfo.Length == 0 && !address.Any(c => char.IsWhiteSpace(c) || char.IsControl(c));

    internal ProviderSettings ForItem(string? address) => string.IsNullOrEmpty(address) || address == BaseUrl ? this : new(address);

    internal bool Official => Uri.TryCreate(BaseUrl, UriKind.Absolute, out var url)
        && url.Scheme == "https" && url.IsDefaultPort && url.Host.Equals("api.dandanplay.net", StringComparison.OrdinalIgnoreCase);

    internal Uri ApiRoot()
    {
        var root = new Uri(BaseUrl.TrimEnd('/') + "/");
        // Misaka-style endpoints contain a private /api/v1/{token} prefix.
        return root.AbsolutePath.Contains("/api/", StringComparison.OrdinalIgnoreCase) ? root : new Uri(root, "api/v2/");
    }
}

public sealed record SourceOverride(long? EpisodeId = null, string Kind = "dandanplay", string? BaseUrl = null)
{
    public Guid? RuleId { get; init; }
    internal bool IsValid(bool admin = false) => (EpisodeId is null or (> 0 and <= 9007199254740991L)) && Kind is "dandanplay" or "bilibili"
        && (string.IsNullOrEmpty(BaseUrl) || admin && Kind == "dandanplay" && EpisodeId.HasValue && ProviderSettings.ValidAddress(BaseUrl));
}
public sealed record SourceLookup(string? BaseUrl, string? Title, int? EpisodeNumber);
public sealed record SourceSnapshot(ProviderSettings Provider, SourceOverride Override, long Revision, string Binding = "auto")
{
    internal string BindingTag => Binding == "admin" && Override.RuleId is Guid rule ? rule.ToString("N")
        : $"{Binding}/{Override.Kind}/{Override.EpisodeId}";
}
public sealed record ProviderUpdate(string BaseUrl, string? AppId, string? AppSecret);
internal sealed record SourceFile(ProviderSettings Provider, Dictionary<Guid, SourceOverride> Overrides);

public sealed class SourceStore(IApplicationPaths paths, DanmakuUserPreferences preferences)
{
    private readonly string directory = Path.Combine(paths.DataPath, "danmaku-sources");
    private readonly object gate = new();
    private SourceFile? file;
    private long revision;

    private SourceFile Current
    {
        get
        {
            if (file is not null) return file;
            var path = Path.Combine(directory, "sources.json");
            if (!File.Exists(path)) return file = new(new(), []);
            using var stream = File.OpenRead(path);
            return file = JsonSerializer.Deserialize<SourceFile>(stream) ?? throw new InvalidDataException("Invalid source settings");
        }
    }

    public SourceSnapshot Read(Guid item)
    {
        lock (gate)
        {
            var state = Current;
            var binding = state.Overrides.GetValueOrDefault(item);
            return new(state.Provider, binding ?? new(), revision, binding?.EpisodeId is null ? "auto" : "admin");
        }
    }

    public SourceSnapshot ReadForUser(Guid item, Guid user)
    {
        var source = Read(item);
        if (source.Override.EpisodeId.HasValue) return source;
        var personal = preferences.GetSource(user, item);
        return personal.EpisodeId.HasValue ? source with { Override = personal, Binding = "personal" } : source;
    }

    public bool TrySetForUser(Guid item, Guid user, SourceOverride value)
    {
        lock (gate)
        {
            if (Current.Overrides.ContainsKey(item)) return false;
            preferences.SetSource(user, item, value);
            return true;
        }
    }

    public bool UpdateProvider(ProviderUpdate update)
    {
        var address = (update.BaseUrl ?? "").Trim().TrimEnd('/');
        var appId = (update.AppId ?? "").Trim();
        if (address.Length > 2048 || appId.Length > 200 || update.AppSecret?.Length > 1024
            || appId.Any(char.IsControl) || update.AppSecret?.Any(char.IsControl) == true) return false;
        if (address.Length != 0 && !ProviderSettings.ValidAddress(address)) return false;
        lock (gate)
        {
            var old = Current;
            var secret = update.AppSecret ?? (old.Provider.BaseUrl == address && old.Provider.AppId == appId ? old.Provider.AppSecret : "");
            var settings = new ProviderSettings(address, appId, secret);
            if (!settings.Official && (appId.Length != 0 || secret.Length != 0)) return false;
            Save(old with { Provider = settings });
        }
        return true;
    }

    public void UpdateOverride(Guid item, SourceOverride value)
    {
        lock (gate)
        {
            var old = Current;
            var mappings = new Dictionary<Guid, SourceOverride>(old.Overrides);
            if (value.EpisodeId.HasValue) mappings[item] = value with { RuleId = Guid.NewGuid() };
            else mappings.Remove(item);
            Save(old with { Overrides = mappings });
        }
    }

    private void Save(SourceFile next)
    {
        Directory.CreateDirectory(directory);
        var path = Path.Combine(directory, "sources.json");
        var temp = Path.Combine(directory, "." + Guid.NewGuid().ToString("N") + ".tmp");
        try
        {
            var options = new FileStreamOptions { Mode = FileMode.CreateNew, Access = FileAccess.Write, Share = FileShare.None };
            if (!OperatingSystem.IsWindows()) options.UnixCreateMode = UnixFileMode.UserRead | UnixFileMode.UserWrite;
            using (var stream = new FileStream(temp, options))
            {
                JsonSerializer.Serialize(stream, next);
                stream.Flush(true);
            }
            File.Move(temp, path, true);
            file = next;
            revision++;
        }
        finally { File.Delete(temp); }
    }
}
