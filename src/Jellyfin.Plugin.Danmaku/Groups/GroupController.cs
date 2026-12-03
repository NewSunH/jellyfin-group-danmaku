using System.ComponentModel.DataAnnotations;
using System.Text.Json.Serialization;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Dto;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace Jellyfin.Plugin.Danmaku.Groups;

[ApiController]
[Authorize]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
[Route("Danmaku/Group")]
public sealed class GroupController(GroupStore store, DanmakuUserPreferences preferences, IUserManager users, ILibraryManager library, IMediaSourceManager sources, DanmakuSettingsStore settings) : ControllerBase
{
    [HttpGet("Preference")]
    public ActionResult<GroupPreference> GetPreference()
    {
        if (!TryGetViewer(out var viewer)) return Forbid();
        return new GroupPreference(preferences.IsEnabled(viewer));
    }

    [HttpPut("Preference")]
    public IActionResult SetPreference([FromBody] SetGroupPreference request)
    {
        if (!TryGetViewer(out var viewer)) return Forbid();
        preferences.SetEnabled(viewer, request.Enabled!.Value);
        return NoContent();
    }

    private bool TryGetViewer(out Guid viewer)
        => Guid.TryParse(User.FindFirst("Jellyfin-UserId")?.Value, out viewer)
            && viewer != Guid.Empty && users.GetUserById(viewer) is not null;

    [HttpGet("Items/{itemId:guid}/Comments")]
    public IActionResult GetComments(Guid itemId, [FromQuery, Required] string mediaSourceId)
    {
        var failure = CheckAccess(itemId, mediaSourceId, out var author, out var source);
        if (failure is not null) return failure;
        var comments = store.ReadComments(author, itemId, source!.Id);
        return comments is null ? Forbid() : Ok(comments.Select(comment => ToResponse(comment, author)));
    }

    [HttpPost("Items/{itemId:guid}/Comments")]
    public IActionResult PostComment(Guid itemId, [FromQuery, Required] string mediaSourceId, [FromBody] NewGroupComment request)
    {
        var failure = CheckAccess(itemId, mediaSourceId, out var author, out var source);
        if (failure is not null) return failure;
        var text = request.Text?.Trim();
        if (string.IsNullOrEmpty(text) || text.Length > 240 || text.Any(char.IsControl)
            || request.Id == Guid.Empty || request.PositionMs < 0
            || (source!.RunTimeTicks is long ticks && request.PositionMs > ticks / TimeSpan.TicksPerMillisecond))
            return BadRequest("Invalid text, position or comment id.");
        var comment = store.Add(itemId, source!.Id, new(Guid.NewGuid(), request.Id, author, request.PositionMs, text,
            request.Color.ToLowerInvariant(), request.Mode));
        return comment is null ? Forbid() : Ok(ToResponse(comment, author));
    }

    private IActionResult? CheckAccess(Guid itemId, string mediaSourceId, out Guid author, out MediaSourceInfo? source)
    {
        source = null;
        // Jellyfin's authentication handler sets this claim for a signed-in user.
        if (!Guid.TryParse(User.FindFirst("Jellyfin-UserId")?.Value, out author) || author == Guid.Empty
            || settings.Mode == "off") return Forbid();
        var user = users.GetUserById(author);
        if (user is null) return Forbid();
        var video = library.GetItemById<Video>(itemId, user);
        if (video is null) return NotFound();
        source = sources.GetStaticMediaSources(video, false, user).FirstOrDefault(s =>
            string.Equals(s.Id, mediaSourceId, StringComparison.OrdinalIgnoreCase)
            || (Guid.TryParse(s.Id, out var sourceGuid) && Guid.TryParse(mediaSourceId, out var requestedGuid)
                && sourceGuid == requestedGuid));
        // A linked alternate cut can live in a different media library.
        if (source is not null && Guid.TryParse(source.Id, out var versionId) && versionId != itemId
            && library.GetItemById<Video>(versionId, user) is null) return NotFound();
        return source is null ? NotFound() : null;
    }

    private static GroupCommentResponse ToResponse(GroupComment comment, Guid viewer)
    {
        var isMine = comment.AuthorId == viewer;
        return new(comment.Id, comment.PositionMs, comment.Text, comment.Color, comment.Mode, isMine,
            isMine ? comment.RequestId : null);
    }
}

public sealed record GroupPreference([property: JsonPropertyName("enabled")] bool Enabled);
public sealed record SetGroupPreference([Required] bool? Enabled);

public sealed record NewGroupComment(Guid Id, long PositionMs, string Text,
    [Required, RegularExpression(@"\A#[0-9A-Fa-f]{6}\z")] string Color = GroupComment.DefaultColor,
    [Required, AllowedValues("scroll", "top", "bottom")] string Mode = GroupComment.DefaultMode);
public sealed record GroupCommentResponse(
    [property: JsonPropertyName("id")] Guid Id,
    [property: JsonPropertyName("positionMs")] long PositionMs,
    [property: JsonPropertyName("text")] string Text,
    [property: JsonPropertyName("color")] string Color,
    [property: JsonPropertyName("mode")] string Mode,
    [property: JsonPropertyName("isMine")] bool IsMine,
    [property: JsonPropertyName("requestId"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] Guid? RequestId);
