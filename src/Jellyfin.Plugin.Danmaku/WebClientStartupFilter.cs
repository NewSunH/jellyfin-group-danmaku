using System.Globalization;
using System.Net;
using System.Text;
using MediaBrowser.Common.Net;
using MediaBrowser.Controller.Configuration;
using MediaBrowser.Controller.Extensions;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Primitives;
using Microsoft.Net.Http.Headers;

namespace Jellyfin.Plugin.Danmaku;

public sealed class WebClientStartupFilter(
    IServerConfigurationManager serverConfiguration,
    IConfiguration configuration,
    ClientScript clientScript) : IStartupFilter
{
    private readonly string? defaultWebCulture = ReadWebCulture();

    private static string? ReadWebCulture()
    {
        var value = Environment.GetEnvironmentVariable("DANMAKU_DEFAULT_WEB_CULTURE");
        if (string.IsNullOrWhiteSpace(value)) return null;
        try { return CultureInfo.GetCultureInfo(value.Trim()).Name; }
        catch (CultureNotFoundException) { return null; }
    }

    public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next)
    {
        return app =>
        {
            if (configuration.HostWebClient())
            {
                var webPath = serverConfiguration.GetNetworkConfiguration().BaseUrl.TrimEnd('/') + "/web/";
                var webIndex = webPath + "index.html";
                app.Use(async (context, nextMiddleware) =>
                {
                    var request = context.Request;
                    if ((HttpMethods.IsGet(request.Method) || HttpMethods.IsHead(request.Method))
                        && (request.Path == webPath || request.Path == webIndex))
                    {
                        await ServeWebShell(context, nextMiddleware);
                    }
                    else
                    {
                        await nextMiddleware(context);
                    }
                });
            }

            next(app);
        };
    }

    // Buffer only the entry HTML. Keeping Jellyfin's downstream pipeline in control
    // preserves its HTTPS redirects, web hosting configuration and other transforms.
    private async Task ServeWebShell(HttpContext context, RequestDelegate next)
    {
        var request = context.Request;
        var response = context.Response;
        var originalBody = response.Body;
        var originalMethod = request.Method;
        var isHead = HttpMethods.IsHead(originalMethod);
        var savedHeaders = new Dictionary<string, StringValues>();
        foreach (var name in new[] { HeaderNames.AcceptEncoding, HeaderNames.IfNoneMatch,
                     HeaderNames.IfModifiedSince, HeaderNames.Range, HeaderNames.IfRange })
        {
            if (request.Headers.TryGetValue(name, out var value))
            {
                savedHeaders.Add(name, value);
                request.Headers.Remove(name);
            }
        }

        using var buffer = new MemoryStream();
        try
        {
            // Calculate the transformed content length for HEAD using the same HTML as GET.
            if (isHead)
            {
                request.Method = HttpMethods.Get;
            }

            response.Body = buffer;
            await next(context);
        }
        finally
        {
            response.Body = originalBody;
            request.Method = originalMethod;
            foreach (var (name, value) in savedHeaders)
            {
                request.Headers[name] = value;
            }
        }

        if (response.StatusCode == StatusCodes.Status200OK
            && response.ContentType?.StartsWith("text/html", StringComparison.OrdinalIgnoreCase) == true
            && !response.Headers.ContainsKey(HeaderNames.ContentEncoding))
        {
            var html = Encoding.UTF8.GetString(buffer.GetBuffer(), 0, checked((int)buffer.Length));
            if (defaultWebCulture is { Length: > 0 })
            {
                var root = html.IndexOf("<html", StringComparison.OrdinalIgnoreCase);
                var endTag = root < 0 ? -1 : html.IndexOf('>', root);
                if (endTag > root && !html.AsSpan(root, endTag - root).Contains("data-culture", StringComparison.OrdinalIgnoreCase))
                    html = html.Insert(root + 5, $" data-culture=\"{WebUtility.HtmlEncode(defaultWebCulture)}\"");
            }
            var end = html.LastIndexOf("</body>", StringComparison.OrdinalIgnoreCase);
            if (end >= 0)
            {
                var tag = $"<script defer src=\"../Danmaku/client.js?v={clientScript.Version}\"></script>";
                var bytes = Encoding.UTF8.GetBytes(html.Insert(end, tag));
                response.Headers.Remove(HeaderNames.ETag);
                response.Headers.Remove(HeaderNames.LastModified);
                response.Headers.Remove(HeaderNames.AcceptRanges);
                response.Headers.CacheControl = "no-cache";
                response.ContentLength = bytes.Length;
                if (!isHead)
                {
                    await originalBody.WriteAsync(bytes, context.RequestAborted);
                }

                return;
            }
        }

        if (!isHead)
        {
            buffer.Position = 0;
            await buffer.CopyToAsync(originalBody, context.RequestAborted);
        }
    }
}
