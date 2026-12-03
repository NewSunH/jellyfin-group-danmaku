using System.Reflection;
using System.Text.Json;
using Jellyfin.Plugin.Danmaku;
using Jellyfin.Plugin.Danmaku.Groups;
using Jellyfin.Plugin.Danmaku.Sources;
using MediaBrowser.Common.Configuration;
using MediaBrowser.Controller;
using MediaBrowser.Controller.Library;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;

var alice = Guid.NewGuid();
var bob = Guid.NewGuid();
CheckUpgrade(null, null, true, true);
CheckUpgrade("members.json", Array.Empty<Guid>(), false, false);
CheckUpgrade("members.json", new[] { alice }, true, false);
CheckUpgrade("membership-policy.json", new { mode = "allowlist", userIds = new[] { bob } }, false, true);
CheckUpgrade("membership-policy.json", new { mode = "denylist", userIds = new[] { bob } }, true, false);
var old = new { Id = Guid.NewGuid(), RequestId = Guid.NewGuid(), AuthorId = alice, PositionMs = 1200L, Text = "Legacy" };
var restored = JsonSerializer.Deserialize<GroupComment>(JsonSerializer.Serialize(old));
Check(restored == new GroupComment(old.Id, old.RequestId, alice, 1200L, "Legacy"), "Old comment format changed.");
Console.WriteLine("Verified per-account preferences, legacy roster migration, retries, restarts and original comments.");

void CheckUpgrade(string? filename, object? policy, bool expectAlice, bool expectBob)
{
    var root = Directory.CreateTempSubdirectory("danmaku-preferences-");
    try
    {
        var users = new List<Guid> { alice, bob };
        var database = DispatchProxy.Create<IDisplayPreferencesManager, TestPreferences>();
        var db = (TestPreferences)database;
        var accounts = DispatchProxy.Create<IUserManager, TestApi>();
        ((TestApi)accounts).Call = (method, _) => method == "GetUsersIds" ? users.ToArray() : throw new NotSupportedException(method);
        var paths = DispatchProxy.Create<IApplicationPaths, TestApi>();
        ((TestApi)paths).Call = (method, _) => method == "get_DataPath" ? root.FullName : throw new NotSupportedException(method);
        using var services = new ServiceCollection().AddSingleton(database).AddSingleton(accounts).BuildServiceProvider();
        DanmakuUserPreferences Start() => new(services.GetRequiredService<IServiceScopeFactory>(), paths, NullLogger<DanmakuUserPreferences>.Instance);

        if (filename is not null)
        {
            var dir = root.CreateSubdirectory("danmaku-group");
            File.WriteAllText(Path.Combine(dir.FullName, filename), JsonSerializer.Serialize(policy));
        }

        var preferences = Start();
        if (policy is not null)
        {
            db.FailAfterNextWrite = true;
            preferences.StartAsync(default).GetAwaiter().GetResult();
            Check(db.PartialWrite, "The interrupted migration did not write its first account.");
            preferences = Start();
        }

        var newUser = Guid.NewGuid();
        users.Add(newUser);
        preferences.StartAsync(default).GetAwaiter().GetResult();
        Check(preferences.IsEnabled(alice) == expectAlice && preferences.IsEnabled(bob) == expectBob, "Wrong upgrade defaults.");
        Check(preferences.IsEnabled(newUser), "New users should start enabled.");
        preferences.SetEnabled(alice, !expectAlice);
        preferences.SetEnabled(bob, !expectBob);

        var item = Guid.NewGuid();
        preferences.SetSource(alice, item, new SourceOverride(1234));
        Check(preferences.GetSource(bob, item) == new SourceOverride(), "Source preference leaked to another account.");
        Check(preferences.GetSource(alice, Guid.NewGuid()) == new SourceOverride(), "Source preference leaked to another item.");

        var restarted = Start();
        restarted.StartAsync(default).GetAwaiter().GetResult();
        Check(restarted.IsEnabled(alice) != expectAlice && restarted.IsEnabled(bob) != expectBob, "Restart overwrote a user preference.");
        Check(restarted.GetSource(alice, item) == new SourceOverride(1234), "Source preference did not survive restart.");
        restarted.SetSource(alice, item, new SourceOverride());
        Check(restarted.GetSource(alice, item) == new SourceOverride(), "Could not clear source preference.");
    }
    finally { root.Delete(recursive: true); }
}

static void Check(bool condition, string error)
{
    if (!condition) throw new InvalidOperationException(error);
}

public class TestApi : DispatchProxy
{
    public Func<string, object?[], object?> Call { get; set; } = null!;
    protected override object? Invoke(MethodInfo? method, object?[]? args) => Call(method!.Name, args!);
}

public class TestPreferences : DispatchProxy
{
    private readonly Dictionary<(Guid User, Guid Item, string Client), Dictionary<string, string?>> rows = [];
    public bool FailAfterNextWrite { get; set; }
    public bool PartialWrite { get; private set; }

    protected override object? Invoke(MethodInfo? method, object?[]? args)
    {
        var key = ((Guid)args![0]!, (Guid)args[1]!, (string)args[2]!);
        if (method!.Name == "ListCustomItemDisplayPreferences")
            return rows.TryGetValue(key, out var prefs) ? new Dictionary<string,string?>(prefs) : new Dictionary<string,string?>();
        if (method.Name != "SetCustomItemDisplayPreferences") throw new NotSupportedException(method.Name);
        rows[key] = new Dictionary<string, string?>((Dictionary<string,string?>)args[3]!);
        if (FailAfterNextWrite)
        {
            FailAfterNextWrite = false;
            PartialWrite = true;
            throw new IOException("Simulated interruption after committing a user preference.");
        }

        return null;
    }
}
