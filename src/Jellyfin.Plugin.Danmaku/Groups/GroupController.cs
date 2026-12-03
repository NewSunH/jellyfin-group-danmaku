using System.ComponentModel.DataAnnotations;
using System.Text.Json.Serialization;
using MediaBrowser.Common.Api;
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
public sealed class GroupController(GroupStore store, IUserManager users, ILibraryManager library, IMediaSourceManager sources, DanmakuSettingsStore settings) : ControllerBase
{
    [HttpGet("Members")]
    [Authorize(Policy = Policies.RequiresElevation)]
    public ActionResult<Guid[]> GetMembers()
    {
        var policy = store.GetPolicy();
        return policy.Mode == GroupMembershipPolicy.Allowlist
            ? policy.UserIds
            : users.GetUsersIds().Except(policy.UserIds).Order().ToArray();
    }

    [HttpPut("Members")]
    [Authorize(Policy = Policies.RequiresElevation)]
    public IActionResult SetMembers([FromBody] Guid[] userIds)
        => SetMembershipPolicy(new GroupMembershipPolicy(GroupMembershipPolicy.Allowlist, userIds));

    [HttpGet("MembershipPolicy")]
    [Authorize(Policy = Policies.RequiresElevation)]
    public ActionResult<GroupMembershipPolicy> GetMembershipPolicy() => store.GetPolicy();

    [HttpPut("MembershipPolicy")]
    [Authorize(Policy = Policies.RequiresElevation)]
    public IActionResult SetMembershipPolicy([FromBody] GroupMembershipPolicy policy)
    {
        if (policy.Mode is not (GroupMembershipPolicy.Allowlist or GroupMembershipPolicy.Denylist) || policy.UserIds is null)
            return BadRequest("Expected a membership mode and a list of user ids.");
        if (policy.UserIds.Distinct().Any(id => id == Guid.Empty || users.GetUserById(id) is null))
            return BadRequest("Unknown Jellyfin user.");
        store.SetPolicy(policy);
        return NoContent();
    }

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
            || settings.Mode == "off" || !store.Includes(author)) return Forbid();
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
