using System.Text.Json.Serialization;
using MediaBrowser.Common.Api;
using MediaBrowser.Model.Plugins;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace Jellyfin.Plugin.Danmaku;

public sealed class DanmakuConfiguration : BasePluginConfiguration
{
    public string Mode { get; set; } = "all";
}

public sealed class DanmakuSettingsStore
{
    private readonly object gate = new();

    public string Mode
    {
        get
        {
            lock (gate)
            {
                var mode = Plugin.Instance?.Configuration.Mode;
                return mode is "all" or "internal" ? mode : "off";
            }
        }
    }

    public void SetMode(string mode)
    {
        lock (gate)
        {
            var plugin = Plugin.Instance ?? throw new InvalidOperationException("Plugin is unavailable.");
            plugin.UpdateConfiguration(new DanmakuConfiguration { Mode = mode });
        }
    }
}

public sealed record ModeSetting([property: JsonPropertyName("mode")] string Mode);

[ApiController]
[Authorize]
[Route("Danmaku/Settings")]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed class SettingsController(DanmakuSettingsStore settings) : ControllerBase
{
    [HttpGet]
    public ActionResult<ModeSetting> GetMode() => new ModeSetting(settings.Mode);

    [HttpPut]
    [Authorize(Policy = Policies.RequiresElevation)]
    public IActionResult SetMode([FromBody] ModeSetting setting)
    {
        if (setting.Mode is not ("off" or "internal" or "all")) return BadRequest("Unknown display mode.");
        settings.SetMode(setting.Mode);
        return NoContent();
    }
}
