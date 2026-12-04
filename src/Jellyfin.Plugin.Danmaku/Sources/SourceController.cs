using MediaBrowser.Common.Api;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace Jellyfin.Plugin.Danmaku.Sources;

[ApiController]
[Authorize]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
[Route("Danmaku/Sources")]
public sealed class SourceController(SourceStore store, SourceResolver resolver, DanmakuSettingsStore settings,
    IUserManager users, ILibraryManager library) : ControllerBase
{
    private static TitleMetadata Metadata(Video video)
    {
        var episode = video as Episode;
        var work = (BaseItem?)episode?.Series ?? video;
        var name = episode is null ? work.Name : episode.Series?.Name ?? episode.SeriesName;
        var original = episode is not null && episode.Series is null ? null : work.OriginalTitle;
        work.ProviderIds.TryGetValue("Tmdb", out var tmdb);
        if (episode is not null && episode.Series is null) tmdb = null;
        return new(name ?? "", original ?? "", long.TryParse(tmdb, out var id) && id > 0 ? tmdb : null,
            work.ProductionYear, video is Movie, episode?.ParentIndexNumber, episode?.IndexNumber,
            episode?.IndexNumberEnd is int end && end != episode.IndexNumber);
    }

    private Video? VisibleItem(Guid id, out Guid userId)
    {
        if (!Guid.TryParse(User.FindFirst("Jellyfin-UserId")?.Value, out userId) || users.GetUserById(userId) is not { } user)
            return null;
        return library.GetItemById<Video>(id, user);
    }

    [HttpGet("Provider")]
    [Authorize(Policy = Policies.RequiresElevation)]
    public IActionResult GetProvider()
    {
        var provider = store.Read(Guid.Empty).Provider;
        return Ok(new { baseUrl = provider.BaseUrl, appId = provider.AppId, hasSecret = provider.AppSecret.Length != 0 });
    }

    [HttpPut("Provider")]
    [Authorize(Policy = Policies.RequiresElevation)]
    public IActionResult SetProvider([FromBody] ProviderUpdate update)
        => store.UpdateProvider(update) ? NoContent() : BadRequest("请填写有效的服务地址。AppId 和 AppSecret 仅用于官方 HTTPS 接口。");

    [HttpGet("Items/{itemId:guid}/Override")]
    [Authorize(Policy = Policies.RequiresElevation)]
    public IActionResult GetOverride(Guid itemId)
    {
        if (VisibleItem(itemId, out _) is null) return NotFound();
        var value = store.Read(itemId).Override;
        return Ok(new { episodeId = value.EpisodeId, kind = value.Kind, baseUrl = value.BaseUrl });
    }

    [HttpPut("Items/{itemId:guid}/Override")]
    [Authorize(Policy = Policies.RequiresElevation)]
    public IActionResult SetOverride(Guid itemId, [FromBody] SourceOverride value)
    {
        if (VisibleItem(itemId, out _) is null) return NotFound();
        if (!value.IsValid(admin: true))
            return BadRequest("源类型或编号无效。");
        store.UpdateOverride(itemId, value);
        return NoContent();
    }

    [HttpGet("Items/{itemId:guid}/Preference")]
    public IActionResult GetPreference(Guid itemId)
    {
        if (VisibleItem(itemId, out var userId) is null) return NotFound();
        var source = store.ReadForUser(itemId, userId);
        return Ok(new { locked = source.Binding == "admin", kind = source.Override.Kind, episodeId = source.Override.EpisodeId, bindingTag = source.BindingTag });
    }

    [HttpPut("Items/{itemId:guid}/Preference")]
    public IActionResult SetPreference(Guid itemId, [FromBody] SourceOverride value)
    {
        if (VisibleItem(itemId, out var userId) is null) return NotFound();
        if (settings.Mode != "all") return Forbid();
        if (!value.IsValid()) return BadRequest("源类型或编号无效。");
        return store.TrySetForUser(itemId, userId, value) ? NoContent() : Conflict("管理员已指定本集弹幕源。");
    }

    [HttpGet("Items/{itemId:guid}/Candidates")]
    public async Task<IActionResult> GetCandidates(Guid itemId, CancellationToken ct)
    {
        if (VisibleItem(itemId, out _) is not { } item) return NotFound();
        if (settings.Mode != "all") return Ok(new { status = "disabled", candidates = Array.Empty<Candidate>() });
        var match = await resolver.Candidates(Metadata(item), store.Read(itemId).Provider, ct).ConfigureAwait(false);
        return Ok(new { status = match.Status, candidates = match.Candidates });
    }

    [HttpPost("Items/{itemId:guid}/Candidates")]
    [Authorize(Policy = Policies.RequiresElevation)]
    public async Task<IActionResult> FindCandidates(Guid itemId, [FromBody] SourceLookup lookup, CancellationToken ct)
    {
        if (VisibleItem(itemId, out _) is not { } item) return NotFound();
        var address = lookup.BaseUrl?.Trim().TrimEnd('/');
        var title = lookup.Title?.Trim();
        if (!string.IsNullOrEmpty(address) && !ProviderSettings.ValidAddress(address) || title?.Length > 240 || lookup.EpisodeNumber is <= 0)
            return BadRequest("请检查弹幕服务地址、片名或集号。");
        if (settings.Mode != "all") return Ok(new { status = "disabled", candidates = Array.Empty<Candidate>() });
        var metadata = Metadata(item);
        if (!string.IsNullOrEmpty(title))
            metadata = metadata with { Title = title, OriginalTitle = "", TmdbId = null, EpisodeNumber = lookup.EpisodeNumber };
        else if (lookup.EpisodeNumber.HasValue)
            metadata = metadata with { EpisodeNumber = lookup.EpisodeNumber };
        var provider = store.Read(itemId).Provider.ForItem(address);
        var match = await resolver.Candidates(metadata, provider, ct, manualLookup: true).ConfigureAwait(false);
        return Ok(new { status = match.Status, candidates = match.Candidates });
    }

    [HttpGet("Items/{itemId:guid}/Comments")]
    public async Task<IActionResult> GetComments(Guid itemId, CancellationToken ct, [FromQuery] int chConvert = 0)
    {
        if (chConvert is < 0 or > 2) return BadRequest("简繁转换参数应为 0、1 或 2。");
        if (VisibleItem(itemId, out var userId) is not { } item) return NotFound();
        if (settings.Mode != "all") return Ok(new CommentsResult("disabled"));
        var source = store.ReadForUser(itemId, userId);
        var result = await resolver.Comments(itemId, Metadata(item), source, ct, chConvert).ConfigureAwait(false);
        if (settings.Mode != "all") return Ok(new CommentsResult("disabled"));
        return Ok(result with { Binding = source.Binding, BindingTag = source.BindingTag, Status = result.Status == "manual" && source.Binding == "personal" ? "personal" : result.Status });
    }
}
