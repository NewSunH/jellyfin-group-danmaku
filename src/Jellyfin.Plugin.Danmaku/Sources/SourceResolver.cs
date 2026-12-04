using System.Globalization;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Xml;
using System.Xml.Linq;
using Microsoft.Extensions.Caching.Memory;

namespace Jellyfin.Plugin.Danmaku.Sources;

public sealed record SourceComment([property:JsonPropertyName("p")] string Parameters,
    [property:JsonPropertyName("m")] string Message, [property:JsonPropertyName("cid")] string Id);
public sealed record CommentsResult([property:JsonPropertyName("status")] string Status,
    [property:JsonPropertyName("episodeId")] long? EpisodeId = null,
    [property:JsonPropertyName("sourceTitle")] string SourceTitle = "",
    [property:JsonIgnore] IReadOnlyList<SourceComment>? Rows = null)
{
    [JsonPropertyName("comments")] public IReadOnlyList<SourceComment> Comments => Rows ?? [];
    [JsonPropertyName("binding")] public string Binding { get; init; } = "auto";
    [JsonPropertyName("bindingTag")] public string BindingTag { get; init; } = "";
    [JsonPropertyName("sources")] public IReadOnlyList<Candidate> Sources { get; init; } = [];
    [JsonPropertyName("retryAfterSeconds")] public int RetryAfterSeconds { get; init; }
}

public sealed class SourceResolver : IDisposable
{
    private readonly HttpClient http = new(new SocketsHttpHandler
    {
        AllowAutoRedirect = false,
        UseCookies = false,
        AutomaticDecompression = DecompressionMethods.All,
        PooledConnectionLifetime = TimeSpan.FromMinutes(10),
        MaxConnectionsPerServer = 6
    }) { Timeout = TimeSpan.FromSeconds(10), MaxResponseContentBufferSize = 10 * 1024 * 1024 };
    private readonly MemoryCache cache = new(new MemoryCacheOptions { SizeLimit = 40 * 1024 * 1024 });
    private readonly SemaphoreSlim[] locks = Enumerable.Range(0, 12).Select(_ => new SemaphoreSlim(1)).ToArray();

    public async Task<CommentsResult> Comments(Guid itemId, TitleMetadata item, SourceSnapshot config, CancellationToken ct, int chConvert = 0)
    {
        // New metadata and admin edits bypass old results, including old negative matches.
        var key = (itemId, item, config.Revision, config.Override, chConvert);
        if (cache.TryGetValue(key, out CommentsResult? hit)) return hit!;
        var gate = locks[(int)((uint)itemId.GetHashCode() % locks.Length)];
        await gate.WaitAsync(ct).ConfigureAwait(false);
        try
        {
            if (cache.TryGetValue(key, out hit)) return hit!;
            CommentsResult result;
            try { result = await Resolve(item, config, ct, chConvert).ConfigureAwait(false); }
            catch (Exception ex) when (ProviderFailure(ex, ct)) { result = new("unavailable") { RetryAfterSeconds = 60 }; }
            if (result.Status == "manual" && result.Comments.Count == 0)
                result = result with { RetryAfterSeconds = 60 };
            var lifetime = result.RetryAfterSeconds > 0 ? TimeSpan.FromSeconds(result.RetryAfterSeconds) : result.Status switch
            {
                "matched" or "manual" => TimeSpan.FromHours(2),
                "unavailable" => TimeSpan.FromMinutes(1),
                _ => TimeSpan.FromMinutes(10)
            };
            long size = CommentSize(result.Comments);
            cache.Set(key, result, new MemoryCacheEntryOptions { Size = size, AbsoluteExpirationRelativeToNow = lifetime });
            return result;
        }
        finally { gate.Release(); }
    }

    private static bool ProviderFailure(Exception e, CancellationToken ct) => e is HttpRequestException or JsonException
        or IOException or XmlException or InvalidDataException || e is OperationCanceledException && !ct.IsCancellationRequested;

    internal async Task<MatchResult> Candidates(TitleMetadata item, ProviderSettings provider, CancellationToken ct, bool manualLookup = false)
    {
        if (!Configured(provider)) return new("unconfigured", [], []);
        try { return await Search(item, provider, ct, manualLookup).ConfigureAwait(false); }
        catch (Exception ex) when (ProviderFailure(ex, ct)) { return new("unavailable", [], []); }
    }

    private static bool Configured(ProviderSettings p) => p.BaseUrl.Length != 0
        && (!p.Official || p.AppId.Length > 0 && p.AppSecret.Length > 0);

    private async Task<CommentsResult> Resolve(TitleMetadata item, SourceSnapshot config, CancellationToken ct, int chConvert)
    {
        var pinned = config.Override;
        if (pinned.EpisodeId is long cid && pinned.Kind == "bilibili")
        {
            var uri = new Uri($"https://comment.bilibili.com/{cid}.xml");
            var bytes = await Download(uri, null, false, ct).ConfigureAwait(false);
            using var reader = XmlReader.Create(new MemoryStream(bytes), new XmlReaderSettings
                { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null, MaxCharactersInDocument = 10 * 1024 * 1024 });
            var doc = XDocument.Load(reader);
            if (doc.Root?.Name.LocalName != "i") throw new InvalidDataException("Unexpected comment data");
            var comments = new List<SourceComment>();
            foreach (var d in doc.Root.Elements("d"))
            {
                var p = ((string?)d.Attribute("p") ?? "").Split(',');
                if (p.Length >= 8)
                    AddComment(comments, $"{p[0]},{p[1]},{p[3]},{p[6]}", d.Value, p[7]);
            }
            return new("manual", cid, $"哔哩哔哩 CID {cid}", comments);
        }
        var provider = config.Provider.ForItem(pinned.BaseUrl);
        if (!Configured(provider)) return new("unconfigured");
        if (pinned.EpisodeId is long manualId)
        {
            var comments = await FetchComments(provider, manualId, chConvert, ct).ConfigureAwait(false);
            return new("manual", manualId, $"弹幕库 #{manualId}", comments);
        }
        var match = await Search(item, provider, ct).ConfigureAwait(false);
        if (match.Preferred.Count == 0) return new(match.Status) { RetryAfterSeconds = match.Incomplete ? 60 : 0 };
        var streams = new List<(Candidate Source, List<SourceComment> Rows)>();
        bool failed = false;
        foreach (var candidate in match.Preferred)
        {
            try
            {
                var key = (provider, config.Revision, candidate.EpisodeId, chConvert);
                if (!cache.TryGetValue(key, out List<SourceComment>? comments) || comments is null)
                {
                    comments = await FetchComments(provider, candidate.EpisodeId, chConvert, ct).ConfigureAwait(false);
                    if (comments.Count > 0 && match.Preferred.Count > 1)
                        cache.Set(key, comments, new MemoryCacheEntryOptions { Size = CommentSize(comments), AbsoluteExpirationRelativeToNow = TimeSpan.FromHours(2) });
                }
                if (comments.Count > 0) streams.Add((candidate, comments));
            }
            catch (Exception ex) when (ProviderFailure(ex, ct)) { failed = true; }
        }
        if (streams.Count == 0)
            return new(failed ? "unavailable" : "empty", match.Preferred[0].EpisodeId, match.Preferred[0].Title) { RetryAfterSeconds = 60 };
        var first = streams[0].Source;
        var title = streams.Count == 1 ? $"{first.Title} · {first.EpisodeTitle}"
            : $"{item.Title} · {string.Join(" + ", streams.Select(s => SourceMatch.Platform(s.Source)))}";
        return new("matched", first.EpisodeId, title, streams.Count == 1 ? streams[0].Rows : MergeComments(streams))
        {
            Sources = streams.Select(s => s.Source).ToArray(),
            RetryAfterSeconds = match.Incomplete || streams.Count < match.Preferred.Count ? 60 : 0
        };
    }

    private static long CommentSize(IReadOnlyList<SourceComment> rows) =>
        700 + rows.Sum(c => 128L + (c.Message.Length + c.Parameters.Length + c.Id.Length) * 2L);

    private static List<SourceComment> MergeComments(List<(Candidate Source, List<SourceComment> Rows)> streams)
    {
        var firstSource = new Dictionary<(double Time, int Mode, int Color, string Sender, string Text), long>();
        var merged = new List<(double Time, SourceComment Comment)>();
        foreach (var (source, rows) in streams)
        {
            foreach (var row in rows)
            {
                // AddComment validated these fields. Comment IDs belong to the upstream platform.
                var p = row.Parameters.Split(',', 4);
                var time = double.Parse(p[0], NumberStyles.Float, CultureInfo.InvariantCulture);
                var key = (time, int.Parse(p[1]), int.Parse(p[2]), p.Length == 4 ? p[3] : "", row.Message);
                if (firstSource.TryGetValue(key, out var owner) && owner != source.EpisodeId) continue;
                firstSource[key] = source.EpisodeId;
                merged.Add((time, row));
            }
        }
        var ordered = merged.OrderBy(r => r.Time).Select(r => r.Comment).ToList();
        if (ordered.Count <= 40000) return ordered;
        // Sample across the whole episode when the combined stream exceeds the player budget.
        return Enumerable.Range(0, 40000).Select(i => ordered[(int)((long)i * (ordered.Count - 1) / 39999)]).ToList();
    }

    private async Task<List<SourceComment>> FetchComments(ProviderSettings provider, long episodeId, int chConvert, CancellationToken ct)
    {
        var url = new Uri(provider.ApiRoot(), $"comment/{episodeId}?withRelated=true&chConvert={chConvert}");
        using var data = await GetJson(url, provider, true, ct).ConfigureAwait(false);
        var list = new List<SourceComment>();
        if (!data.RootElement.TryGetProperty("comments", out var rows) || rows.ValueKind != JsonValueKind.Array)
            throw new InvalidDataException("Invalid provider comments");
        foreach (var entry in rows.EnumerateArray())
            AddComment(list, SourceMatch.Text(entry,"p"), SourceMatch.Text(entry,"m"), SourceMatch.Text(entry,"cid"));
        return list;
    }

    private static void AddComment(List<SourceComment> list, string p, string m, string id)
    {
        if (list.Count >= 40000 || p.Length > 400 || m.Length is 0 or > 600 || id.Length > 100) return;
        var parts = p.Split(',', 4);
        if (parts.Length < 3 || !double.TryParse(parts[0], NumberStyles.Float, CultureInfo.InvariantCulture, out var sec)
            || !double.IsFinite(sec) || sec < 0 || !int.TryParse(parts[1], out var mode) || mode is < 1 or > 6
            || !int.TryParse(parts[2], out var color) || color is < 0 or > 0xffffff) return;
        list.Add(new(p, m, id));
    }

    private async Task<MatchResult> Search(TitleMetadata item, ProviderSettings provider, CancellationToken ct, bool manualLookup = false)
    {
        if (!manualLookup && !item.IsMovie && item.EpisodeNumber is null) return new("unmatched", [], []);
        var titles = new[] { item.Title.Trim(), item.OriginalTitle.Trim() }
            .Where(s => s.Length is >= 1 and <= 240).Distinct(StringComparer.OrdinalIgnoreCase).ToArray();
        if (titles.Length == 0) return new("unmatched", [], []);
        var pages = new List<SourcePage>();
        bool catalog = false, incomplete = false;
        foreach (var title in titles)
        {
            try
            {
                if (!catalog)
                {
                    try
                    {
                        bool byId = title == titles[0] && item.TmdbId is not null;
                        var page = await EpisodeSearch(title, item, provider, byId, ct).ConfigureAwait(false);
                        pages.Add(page);
                        if (byId && SourceMatch.Choose(page.Works, item, page.Truncated).Status == "unmatched")
                            pages.Add(await EpisodeSearch(title, item, provider, false, ct).ConfigureAwait(false));
                        continue;
                    }
                    catch (HttpRequestException ex) when (ex.StatusCode == HttpStatusCode.NotFound)
                    {
                        // A v2 provider may expose only work search and details.
                        catalog = true;
                    }
                }
                pages.Add(await SearchCatalog(title, item, provider, ct, manualLookup).ConfigureAwait(false));
            }
            catch (Exception ex) when (ProviderFailure(ex, ct))
            {
                incomplete = true;
                if (ex is HttpRequestException { StatusCode: HttpStatusCode.TooManyRequests or HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden }) break;
            }
        }
        if (pages.Count == 0) return new("unavailable", [], [], true);
        var result = SourceMatch.Choose(pages.SelectMany(p => p.Works), item, pages.Any(p => p.Truncated), manualLookup ? item.EpisodeNumber : null);
        if (incomplete && result.Status == "unmatched") return result with { Status = "unavailable", Incomplete = true };
        return result with { Incomplete = incomplete };
    }

    private async Task<SourcePage> EpisodeSearch(string title, TitleMetadata item, ProviderSettings provider, bool useTmdb, CancellationToken ct)
    {
        string q = "anime=" + Uri.EscapeDataString(title);
        if (useTmdb) q += $"&tmdbId={item.TmdbId}&tmdbIdType={(item.IsMovie ? 1 : 0)}";
        if (item.EpisodeNumber is > 0) q += "&episode=" + item.EpisodeNumber;
        using var doc = await GetJson(new Uri(provider.ApiRoot(), "search/episodes?" + q), provider, false, ct).ConfigureAwait(false);
        return SourceMatch.EpisodePage(doc.RootElement, useTmdb && provider.Official);
    }

    private async Task<SourcePage> SearchCatalog(string title, TitleMetadata item, ProviderSettings provider, CancellationToken ct, bool manualLookup)
    {
        const int detailLimit = 5;
        var root = provider.ApiRoot();
        var search = await CatalogJson(new Uri(root, "search/anime?keyword=" + Uri.EscapeDataString(title)), provider, ct).ConfigureAwait(false);
        if (!search.TryGetProperty("animes", out var rows) || rows.ValueKind != JsonValueKind.Array)
            throw new InvalidDataException("Missing work list");
        var choices = rows.EnumerateArray().Where(r => r.ValueKind == JsonValueKind.Object && (manualLookup || SourceMatch.IsMovie(r) == item.IsMovie))
            .Select(r => (Row: r, Id: CatalogId(r)))
            .Where(x => x.Id.Length > 0).DistinctBy(x => x.Id)
            .OrderByDescending(x => SourceMatch.TitleMatches(SourceMatch.Text(x.Row, "animeTitle"), item))
            .ThenByDescending(x => SourceMatch.IsMovie(x.Row) == item.IsMovie)
            .Take(detailLimit + 1).ToArray();
        var truncated = choices.Length > detailLimit || search.TryGetProperty("hasMore", out var more) && more.ValueKind == JsonValueKind.True;
        var works = new List<SourceWork>();
        foreach (var (row, id) in choices.Take(detailLimit))
        {
            var result = await CatalogJson(new Uri(root, "bangumi/" + id), provider, ct).ConfigureAwait(false);
            if (!result.TryGetProperty("bangumi", out var work) || work.ValueKind != JsonValueKind.Object
                || !work.TryGetProperty("episodes", out var episodes) || episodes.ValueKind != JsonValueKind.Array
                || CatalogId(work) is { Length: > 0 } returnedId && returnedId != id)
                throw new InvalidDataException("Invalid work details");
            var date = SourceMatch.Text(row, "startDate");
            int? year = date.Length >= 4 && int.TryParse(date.AsSpan(0, 4), out var y) && y > 1 ? y : null;
            works.Add(new(work, year, Catalog: true));
        }
        return new(works, truncated);
    }

    private static string CatalogId(JsonElement row)
    {
        var id = SourceMatch.Text(row, "bangumiId");
        if (id.Length == 0) id = SourceMatch.Text(row, "animeId");
        return id.Length is > 0 and <= 100 && id.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_') ? id : "";
    }

    private async Task<JsonElement> CatalogJson(Uri uri, ProviderSettings provider, CancellationToken ct)
    {
        var key = (uri, provider);
        if (cache.TryGetValue(key, out JsonElement hit)) return hit;
        using var doc = await GetJson(uri, provider, false, ct).ConfigureAwait(false);
        var result = doc.RootElement.Clone();
        return cache.Set(key, result, new MemoryCacheEntryOptions
        {
            Size = 512L + 4L * result.GetRawText().Length,
            AbsoluteExpirationRelativeToNow = TimeSpan.FromMinutes(20)
        });
    }

    private async Task<JsonDocument> GetJson(Uri uri, ProviderSettings p, bool cdn, CancellationToken ct)
    {
        var data = JsonDocument.Parse(await Download(uri, p, cdn, ct).ConfigureAwait(false));
        if (data.RootElement.ValueKind != JsonValueKind.Object
            || data.RootElement.TryGetProperty("success", out var success) && success.ValueKind == JsonValueKind.False
            || data.RootElement.TryGetProperty("errorCode", out var error) && error.ValueKind == JsonValueKind.Number && error.TryGetInt64(out var code) && code != 0)
        {
            data.Dispose();
            throw new InvalidDataException("Provider rejected the request");
        }
        return data;
    }

    private async Task<byte[]> Download(Uri uri, ProviderSettings? settings, bool cdn, CancellationToken ct)
    {
        var original = uri;
        for (var hops = 0; hops < 3; hops++)
        {
            using var request = new HttpRequestMessage(HttpMethod.Get, uri);
            request.Headers.UserAgent.ParseAdd("Jellyfin-Group-Danmaku/0.2");
            if (settings?.Official == true && hops == 0)
            {
                var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds().ToString(CultureInfo.InvariantCulture);
                var hash = SHA256.HashData(Encoding.UTF8.GetBytes(settings.AppId + now + uri.AbsolutePath + settings.AppSecret));
                request.Headers.Add("X-AppId", settings.AppId);
                request.Headers.Add("X-Timestamp", now);
                request.Headers.Add("X-Signature", Convert.ToBase64String(hash));
            }
            using var response = await http.SendAsync(request, ct).ConfigureAwait(false);
            if (cdn && (int)response.StatusCode is >= 300 and < 400 && response.Headers.Location is Uri loc)
            {
                var target = new Uri(uri, loc);
                bool officialCdn = settings?.Official == true && target.Scheme == "https" && target.IsDefaultPort
                    && (target.Host.EndsWith(".dandanplay.net", StringComparison.OrdinalIgnoreCase)
                    || target.Host.EndsWith(".dandanplay.com", StringComparison.OrdinalIgnoreCase));
                if (target.UserInfo.Length != 0 || target.GetLeftPart(UriPartial.Authority) != original.GetLeftPart(UriPartial.Authority) && !officialCdn)
                    throw new HttpRequestException("Untrusted provider redirect");
                uri = target;
                continue;
            }
            response.EnsureSuccessStatusCode();
            return await response.Content.ReadAsByteArrayAsync(ct).ConfigureAwait(false);
        }
        throw new HttpRequestException("Too many provider redirects");
    }

    public void Dispose()
    {
        http.Dispose();
        cache.Dispose();
    }
}
