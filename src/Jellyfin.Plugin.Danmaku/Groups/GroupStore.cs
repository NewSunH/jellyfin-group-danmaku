using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using MediaBrowser.Common.Configuration;
using MediaBrowser.Controller;
using MediaBrowser.Controller.Plugins;
using Microsoft.Extensions.DependencyInjection;

namespace Jellyfin.Plugin.Danmaku.Groups;

public sealed record GroupComment(Guid Id, Guid RequestId, Guid AuthorId, long PositionMs, string Text,
    string Color = GroupComment.DefaultColor, string Mode = GroupComment.DefaultMode)
{
    public const string DefaultColor = "#ffffff";
    public const string DefaultMode = "scroll";
}

public sealed class GroupRegistration : IPluginServiceRegistrator
{
    public void RegisterServices(IServiceCollection services, IServerApplicationHost applicationHost)
    {
        services.AddSingleton<DanmakuUserPreferences>();
        services.AddHostedService(provider => provider.GetRequiredService<DanmakuUserPreferences>());
        services.AddSingleton<GroupStore>();
    }
}

public sealed class GroupStore(IApplicationPaths paths, DanmakuUserPreferences preferences)
{
    private readonly object gate = new();
    private readonly GroupFiles files = new(paths);

    public List<GroupComment>? ReadComments(Guid userId, Guid itemId, string sourceId)
    {
        lock (gate)
        {
            if (!preferences.IsEnabled(userId)) return null;
            return files.Read<List<GroupComment>>(FileName(itemId, sourceId)) ?? [];
        }
    }

    public GroupComment? Add(Guid itemId, string sourceId, GroupComment comment)
    {
        lock (gate)
        {
            if (!preferences.IsEnabled(comment.AuthorId)) return null;
            var filename = FileName(itemId, sourceId);
            var comments = files.Read<List<GroupComment>>(filename) ?? [];
            var prior = comments.Find(c => c.AuthorId == comment.AuthorId && c.RequestId == comment.RequestId);
            if (prior is not null) return prior;
            comments.Add(comment);
            files.Save(filename, comments);
            return comment;
        }
    }

    private static string FileName(Guid itemId, string sourceId)
    {
        var version = SHA256.HashData(Encoding.UTF8.GetBytes(sourceId));
        return $"{itemId:N}-{Convert.ToHexString(version)}.json";
    }
}

internal sealed class GroupFiles(IApplicationPaths paths)
{
    private readonly string directory = Path.Combine(paths.DataPath, "danmaku-group");

    public T? Read<T>(string name)
    {
        var path = Path.Combine(directory, name);
        try
        {
            using var stream = File.OpenRead(path);
            return JsonSerializer.Deserialize<T>(stream) ?? throw new InvalidDataException("Invalid group data.");
        }
        catch (FileNotFoundException) { return default; }
        catch (DirectoryNotFoundException) { return default; }
    }

    public void Save<T>(string name, T value)
    {
        Directory.CreateDirectory(directory);
        var destination = Path.Combine(directory, name);
        var temporary = Path.Combine(directory, "." + Guid.NewGuid().ToString("N") + ".tmp");
        try
        {
            using (var stream = File.Create(temporary))
            {
                JsonSerializer.Serialize(stream, value);
                stream.Flush(flushToDisk: true);
            }
            File.Move(temporary, destination, overwrite: true);
        }
        finally
        {
            File.Delete(temporary);
        }
    }
}
