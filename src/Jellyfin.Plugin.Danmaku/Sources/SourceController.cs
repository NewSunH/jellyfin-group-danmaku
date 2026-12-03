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

    private Video? VisibleItem(Guid id)
    {
        if (!Guid.TryParse(User.FindFirst("Jellyfin-UserId")?.Value, out var userId) || users.GetUserById(userId) is not { } user)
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
        if (VisibleItem(itemId) is null) return NotFound();
        var value = store.Read(itemId).Override;
        return Ok(new { episodeId = value.EpisodeId, kind = value.Kind });
    }

    [HttpPut("Items/{itemId:guid}/Override")]
    [Authorize(Policy = Policies.RequiresElevation)]
    public IActionResult SetOverride(Guid itemId, [FromBody] SourceOverride value)
    {
        if (VisibleItem(itemId) is null) return NotFound();
        if (value.EpisodeId is <= 0 or > 9007199254740991L || value.Kind is not ("dandanplay" or "bilibili"))
            return BadRequest("源类型或编号无效。");
        store.UpdateOverride(itemId, value);
        return NoContent();
    }

    [HttpGet("Items/{itemId:guid}/Candidates")]
    [Authorize(Policy = Policies.RequiresElevation)]
    public async Task<IActionResult> GetCandidates(Guid itemId, CancellationToken ct)
    {
        if (VisibleItem(itemId) is not { } item) return NotFound();
        if (settings.Mode != "all") return Ok(new { status = "disabled", candidates = Array.Empty<Candidate>() });
        var match = await resolver.Candidates(Metadata(item), store.Read(itemId).Provider, ct).ConfigureAwait(false);
        return Ok(new { status = match.Status, candidates = match.Candidates });
    }

    [HttpGet("Items/{itemId:guid}/Comments")]
    public async Task<IActionResult> GetComments(Guid itemId, CancellationToken ct, [FromQuery] int chConvert = 0)
    {
        if (chConvert is < 0 or > 2) return BadRequest("简繁转换参数应为 0、1 或 2。");
        if (VisibleItem(itemId) is not { } item) return NotFound();
        if (settings.Mode != "all") return Ok(new CommentsResult("disabled"));
        var result = await resolver.Comments(itemId, Metadata(item), store.Read(itemId), ct, chConvert).ConfigureAwait(false);
        return Ok(settings.Mode == "all" ? result : new CommentsResult("disabled"));
    }
}
