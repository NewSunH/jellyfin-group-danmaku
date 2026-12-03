using System.Security.Cryptography;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace Jellyfin.Plugin.Danmaku;

public sealed class ClientScript
{
    public ClientScript()
    {
        using var buffer = new MemoryStream();
        foreach (string resource in new[] { "Danmaku.upstream.js", "Danmaku.admin.js", "Danmaku.groups.js" })
        {
            using var stream = typeof(Plugin).Assembly.GetManifestResourceStream(resource)
                ?? throw new InvalidOperationException($"Missing embedded script: {resource}");
            stream.CopyTo(buffer);
            buffer.Write("\n;\n"u8);
        }

        Bytes = buffer.ToArray();
        Version = Convert.ToHexStringLower(SHA256.HashData(Bytes))[..16];
    }

    public byte[] Bytes { get; }

    public string Version { get; }
}

[ApiController]
[AllowAnonymous]
[Route("Danmaku")]
public sealed class ClientScriptController(ClientScript script) : ControllerBase
{
    [HttpGet("client.js")]
    [HttpHead("client.js")]
    public IActionResult GetScript([FromQuery] string? v)
    {
        Response.Headers.CacheControl = v == script.Version
            ? "public, max-age=31536000, immutable"
            : "no-cache";
        return File(script.Bytes, "text/javascript; charset=utf-8");
    }
}
