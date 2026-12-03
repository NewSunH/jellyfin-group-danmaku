using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using MediaBrowser.Common.Configuration;
using MediaBrowser.Controller;
using MediaBrowser.Controller.Plugins;
using Microsoft.Extensions.DependencyInjection;

namespace Jellyfin.Plugin.Danmaku.Groups;

public sealed record GroupComment(Guid Id, Guid RequestId, Guid AuthorId, long PositionMs, string Text);

public sealed class GroupRegistration : IPluginServiceRegistrator
{
    public void RegisterServices(IServiceCollection services, IServerApplicationHost applicationHost)
        => services.AddSingleton<GroupStore>();
}

public sealed class GroupStore(IApplicationPaths paths)
{
    // One small JSON file per media version. A single lock orders membership changes
    // with reads and writes. Renaming within the directory commits one complete file.
    private readonly object gate = new();
    private readonly string directory = Path.Combine(paths.DataPath, "danmaku-group");
    private HashSet<Guid>? members;

    private HashSet<Guid> CurrentMembers => members ??= Read<HashSet<Guid>>("members.json") ?? [];

    public Guid[] GetMembers()
    {
        lock (gate) return CurrentMembers.ToArray();
    }

    public void SetMembers(IEnumerable<Guid> userIds)
    {
        lock (gate)
        {
            var next = userIds.ToHashSet();
            Save("members.json", next);
            members = next;
        }
    }

    public bool Includes(Guid userId)
    {
        lock (gate) return CurrentMembers.Contains(userId);
    }

    public List<GroupComment>? ReadComments(Guid userId, Guid itemId, string sourceId)
    {
        lock (gate)
        {
            if (!CurrentMembers.Contains(userId)) return null;
            return Read<List<GroupComment>>(FileName(itemId, sourceId)) ?? [];
        }
    }

    public GroupComment? Add(Guid itemId, string sourceId, GroupComment comment)
    {
        lock (gate)
        {
            if (!CurrentMembers.Contains(comment.AuthorId)) return null;
            var filename = FileName(itemId, sourceId);
            var comments = Read<List<GroupComment>>(filename) ?? [];
            var prior = comments.Find(c => c.AuthorId == comment.AuthorId && c.RequestId == comment.RequestId);
            if (prior is not null) return prior;
            comments.Add(comment);
            Save(filename, comments);
            return comment;
        }
    }

    private static string FileName(Guid itemId, string sourceId)
    {
        var version = SHA256.HashData(Encoding.UTF8.GetBytes(sourceId));
        return $"{itemId:N}-{Convert.ToHexString(version)}.json";
    }

    private T? Read<T>(string name)
    {
        var path = Path.Combine(directory, name);
        if (!File.Exists(path)) return default;
        using var stream = File.OpenRead(path);
        return JsonSerializer.Deserialize<T>(stream) ?? throw new InvalidDataException("Invalid group data.");
    }

    private void Save<T>(string name, T value)
    {
        Directory.CreateDirectory(directory);
        var destination = Path.Combine(directory, name);
        var temporary = destination + ".tmp";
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
