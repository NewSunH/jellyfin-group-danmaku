using System.Text.Json;
using System.Text.Json.Serialization;
using Jellyfin.Plugin.Danmaku.Groups;
using Jellyfin.Plugin.Danmaku.Sources;
using MediaBrowser.Common.Configuration;
using MediaBrowser.Controller;
using MediaBrowser.Controller.Library;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace Jellyfin.Plugin.Danmaku;

public sealed class DanmakuUserPreferences(
    IServiceScopeFactory scopes,
    IApplicationPaths paths,
    ILogger<DanmakuUserPreferences> logger) : IHostedService
{
    private const string Client = "Jellyfin.Plugin.Danmaku";
    private const string EnabledKey = "GroupEnabled";
    private const string SourceKey = "SourceOverride";
    private const string MigrationFile = "user-preferences-migration.json";
    private readonly GroupFiles files = new(paths);
    private readonly object gate = new();
    private bool migrated;

    public Task StartAsync(CancellationToken cancellationToken)
    {
        try
        {
            lock (gate)
            {
                using var scope = scopes.CreateScope();
                MigrateMembership(scope.ServiceProvider);
            }
        }
        catch (Exception error)
        {
            // A failed migration must not stop Jellyfin or silently enable old excluded users.
            logger.LogError(error, "Could not migrate Danmaku user preferences. The next preference read or write will retry.");
        }

        return Task.CompletedTask;
    }

    public Task StopAsync(CancellationToken cancellationToken) => Task.CompletedTask;

    public bool IsEnabled(Guid userId)
    {
        lock (gate)
        {
            using var scope = scopes.CreateScope();
            MigrateMembership(scope.ServiceProvider);
            var manager = scope.ServiceProvider.GetRequiredService<IDisplayPreferencesManager>();
            var values = manager.ListCustomItemDisplayPreferences(userId, Guid.Empty, Client);
            return !values.TryGetValue(EnabledKey, out var value) || string.Equals(value, "true", StringComparison.OrdinalIgnoreCase);
        }
    }

    public void SetEnabled(Guid userId, bool enabled)
    {
        lock (gate)
        {
            using var scope = scopes.CreateScope();
            MigrateMembership(scope.ServiceProvider);
            var manager = scope.ServiceProvider.GetRequiredService<IDisplayPreferencesManager>();
            var values = manager.ListCustomItemDisplayPreferences(userId, Guid.Empty, Client);
            values[EnabledKey] = enabled ? "true" : "false";
            manager.SetCustomItemDisplayPreferences(userId, Guid.Empty, Client, values);
        }
    }

    public SourceOverride GetSource(Guid userId, Guid itemId)
    {
        lock (gate)
        {
            using var scope = scopes.CreateScope();
            var manager = scope.ServiceProvider.GetRequiredService<IDisplayPreferencesManager>();
            var values = manager.ListCustomItemDisplayPreferences(userId, itemId, Client);
            if (!values.TryGetValue(SourceKey, out var json) || json is null) return new();
            try
            {
                return JsonSerializer.Deserialize<SourceOverride>(json) is { } value && value.IsValid() ? value : new();
            }
            catch (JsonException)
            {
                // Other Jellyfin clients can also write native custom display preferences.
                return new();
            }
        }
    }

    public void SetSource(Guid userId, Guid itemId, SourceOverride value)
    {
        lock (gate)
        {
            using var scope = scopes.CreateScope();
            var manager = scope.ServiceProvider.GetRequiredService<IDisplayPreferencesManager>();
            var values = manager.ListCustomItemDisplayPreferences(userId, itemId, Client);
            if (value.EpisodeId.HasValue) values[SourceKey] = JsonSerializer.Serialize(value);
            else if (!values.Remove(SourceKey)) return;
            manager.SetCustomItemDisplayPreferences(userId, itemId, Client, values);
        }
    }

    private void MigrateMembership(IServiceProvider services)
    {
        if (migrated) return;
        // Freeze the upgrade population before the first write. A restart midway must not
        // enroll later accounts in the legacy policy. An empty snapshot records completion.
        var pending = files.Read<Dictionary<Guid, bool>>(MigrationFile);
        if (pending is null)
        {
            var policy = files.Read<LegacyMembership>("membership-policy.json");
            if (policy is null && files.Read<Guid[]>("members.json") is { } legacy)
                policy = new("allowlist", legacy);
            if (policy is null) { migrated = true; return; }
            if (policy.Mode is not ("allowlist" or "denylist") || policy.UserIds is null || policy.UserIds.Contains(Guid.Empty))
                throw new InvalidDataException("Invalid legacy Danmaku membership policy.");

            var selected = policy.UserIds.ToHashSet();
            pending = services.GetRequiredService<IUserManager>().GetUsersIds()
                .ToDictionary(id => id, id => selected.Contains(id) == (policy.Mode == "allowlist"));
            files.Save(MigrationFile, pending);
        }

        if (pending.Count > 0)
        {
            var currentUsers = services.GetRequiredService<IUserManager>().GetUsersIds().ToHashSet();
            var manager = services.GetRequiredService<IDisplayPreferencesManager>();
            foreach (var (id, enabled) in pending)
            {
                if (!currentUsers.Contains(id)) continue;
                var values = manager.ListCustomItemDisplayPreferences(id, Guid.Empty, Client);
                if (!values.TryAdd(EnabledKey, enabled ? "true" : "false")) continue;
                manager.SetCustomItemDisplayPreferences(id, Guid.Empty, Client, values);
            }

            pending.Clear();
            files.Save(MigrationFile, pending);
        }

        migrated = true;
    }

    private sealed record LegacyMembership([property: JsonPropertyName("mode")] string Mode,
        [property: JsonPropertyName("userIds")] Guid[] UserIds);
}
