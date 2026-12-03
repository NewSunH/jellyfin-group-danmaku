using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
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

public sealed record GroupMembershipPolicy(
    [property: JsonPropertyName("mode")] string Mode,
    [property: JsonPropertyName("userIds")] Guid[] UserIds)
{
    public const string Allowlist = "allowlist";
    public const string Denylist = "denylist";

    // The store normalizes every policy before checking membership.
    internal bool Includes(Guid id)
        => id != Guid.Empty && ((Array.BinarySearch(UserIds, id) >= 0) == (Mode == Allowlist));

    internal GroupMembershipPolicy Normalize()
    {
        if (Mode is not (Allowlist or Denylist) || UserIds is null || UserIds.Contains(Guid.Empty))
            throw new InvalidDataException("Invalid membership policy.");
        return this with { UserIds = UserIds.Distinct().Order().ToArray() };
    }
}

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
    private GroupMembershipPolicy? policy;

    private GroupMembershipPolicy CurrentPolicy => policy ??= LoadPolicy();

    private GroupMembershipPolicy LoadPolicy()
    {
        if (Read<GroupMembershipPolicy>("membership-policy.json") is { } saved) return saved.Normalize();
        // Even an explicitly empty legacy allowlist must keep existing access restrictions.
        return Read<Guid[]>("members.json") is { } legacy
            ? new GroupMembershipPolicy(GroupMembershipPolicy.Allowlist, legacy).Normalize()
            : new GroupMembershipPolicy(GroupMembershipPolicy.Denylist, []);
    }

    public GroupMembershipPolicy GetPolicy()
    {
        lock (gate)
        {
            var current = CurrentPolicy;
            return current with { UserIds = (Guid[])current.UserIds.Clone() };
        }
    }

    public void SetPolicy(GroupMembershipPolicy value)
    {
        lock (gate)
        {
            var next = value.Normalize();
            Save("membership-policy.json", next);
            policy = next;
        }
    }

    public bool Includes(Guid userId)
    {
        lock (gate) return CurrentPolicy.Includes(userId);
    }

    public List<GroupComment>? ReadComments(Guid userId, Guid itemId, string sourceId)
    {
        lock (gate)
        {
            if (!CurrentPolicy.Includes(userId)) return null;
            return Read<List<GroupComment>>(FileName(itemId, sourceId)) ?? [];
        }
    }

    public GroupComment? Add(Guid itemId, string sourceId, GroupComment comment)
    {
        lock (gate)
        {
            if (!CurrentPolicy.Includes(comment.AuthorId)) return null;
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
        try
        {
            using var stream = File.OpenRead(path);
            return JsonSerializer.Deserialize<T>(stream) ?? throw new InvalidDataException("Invalid group data.");
        }
        catch (FileNotFoundException) { return default; }
        catch (DirectoryNotFoundException) { return default; }
    }

    private void Save<T>(string name, T value)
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
