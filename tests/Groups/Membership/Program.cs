using System.Reflection;
using System.Text.Json;
using Jellyfin.Plugin.Danmaku.Groups;
using MediaBrowser.Common.Configuration;

var member = Guid.NewGuid();
var other = Guid.NewGuid();
CheckUpgrade(null, true, true);
CheckUpgrade([], false, false);
CheckUpgrade([member], true, false);
var legacyComment = new { Id = Guid.NewGuid(), RequestId = Guid.NewGuid(), AuthorId = member, PositionMs = 1200L, Text = "Legacy" };
var restored = JsonSerializer.Deserialize<GroupComment>(JsonSerializer.Serialize(legacyComment));
if (restored != new GroupComment(legacyComment.Id, legacyComment.RequestId, member, 1200L, "Legacy", "#ffffff", "scroll"))
    throw new InvalidOperationException("Old stored comments must retain their identity, timing and default format.");
Console.WriteLine("Verified fresh installation, legacy member lists and old comment files.");

void CheckUpgrade(Guid[]? legacyIds, bool expectMember, bool expectOther)
{
    var root = Directory.CreateTempSubdirectory("danmaku-membership-");
    try
    {
        var paths = DispatchProxy.Create<IApplicationPaths, TestPaths>();
        ((TestPaths)paths).DataPath = root.FullName;
        if (legacyIds is not null)
        {
            var data = root.CreateSubdirectory("danmaku-group");
            File.WriteAllText(Path.Combine(data.FullName, "members.json"), JsonSerializer.Serialize(legacyIds));
        }
        // Check the original instance and a subsequent server startup against the same data.
        for (var startup = 0; startup < 2; startup++)
        {
            var store = new GroupStore(paths);
            if (store.Includes(member) != expectMember || store.Includes(other) != expectOther)
                throw new InvalidOperationException($"Incorrect access after loading {legacyIds?.Length.ToString() ?? "no"} legacy entries.");
        }
        new GroupStore(paths).SetPolicy(new GroupMembershipPolicy("denylist", [member]));
        var updated = new GroupStore(paths);
        if (updated.Includes(member) || !updated.Includes(other))
            throw new InvalidOperationException("An explicit policy edit must survive restart and supersede the legacy file.");
    }
    finally { root.Delete(recursive: true); }
}

public class TestPaths : DispatchProxy
{
    public string DataPath { get; set; } = "";
    protected override object? Invoke(MethodInfo? method, object?[]? args)
        => method?.Name == "get_DataPath" ? DataPath : throw new NotSupportedException(method?.Name);
}
