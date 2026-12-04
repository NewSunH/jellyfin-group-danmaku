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
            catch (Exception ex) when (ProviderFailure(ex, ct)) { result = new("unavailable"); }
            var lifetime = result.Status switch
            {
                "matched" or "manual" => TimeSpan.FromHours(2),
                "unavailable" => TimeSpan.FromMinutes(1),
                _ => TimeSpan.FromMinutes(10)
            };
            long size = 700 + result.Comments.Sum(c => 128L + (c.Message.Length + c.Parameters.Length + c.Id.Length) * 2L);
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
        if (match.Preferred.Count == 0) return new(match.Status);
        foreach (var candidate in match.Preferred)
        {
            var comments = await FetchComments(provider, candidate.EpisodeId, chConvert, ct).ConfigureAwait(false);
            if (comments.Count != 0)
                return new("matched", candidate.EpisodeId, $"{candidate.Title} · {candidate.EpisodeTitle}", comments);
        }
        return new("empty", match.Preferred[0].EpisodeId, match.Preferred[0].Title);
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
        var titles = new[] { item.Title, item.OriginalTitle }.Where(s => s.Length is >= 1 and <= 240).Distinct().ToArray();
        if (titles.Length == 0) return new("unmatched", [], []);
        var root = provider.ApiRoot();
        var candidates = new Dictionary<long,Candidate>();
        async Task<MatchResult> Query(string title, bool useTmdb)
        {
            string q = "anime=" + Uri.EscapeDataString(title);
            if (useTmdb) q += $"&tmdbId={item.TmdbId}&tmdbIdType={(item.IsMovie ? 1 : 0)}";
            if (item.EpisodeNumber is > 0) q += "&episode=" + item.EpisodeNumber;
            using var doc = await GetJson(new Uri(root, "search/episodes?" + q), provider, false, ct).ConfigureAwait(false);
            return SourceMatch.Choose(doc.RootElement, item, useTmdb && provider.Official);
        }
        void Remember(MatchResult match)
        {
            foreach (var candidate in match.Candidates) candidates.TryAdd(candidate.EpisodeId, candidate);
        }
        try
        {
            if (item.TmdbId is not null)
            {
                var byId = await Query(titles[0], true).ConfigureAwait(false);
                if (byId.Status != "unmatched" || manualLookup && byId.Candidates.Count > 0) return byId;
                Remember(byId);
            }
            foreach (var title in titles)
            {
                var named = await Query(title, false).ConfigureAwait(false);
                if (named.Status != "unmatched" || manualLookup && named.Candidates.Count > 0) return named;
                Remember(named);
            }
            return new("unmatched", [], candidates.Values.Take(150).ToArray());
        }
        catch (HttpRequestException ex) when (ex.StatusCode == HttpStatusCode.NotFound)
        {
            // Some v2 providers implement work search and details but omit the episode search route.
        }
        foreach (var title in titles)
        {
            var named = await SearchCatalog(title, item, provider, ct, manualLookup).ConfigureAwait(false);
            if (named.Status != "unmatched" || manualLookup && named.Candidates.Count > 0) return named;
            Remember(named);
        }
        return new("unmatched", [], candidates.Values.Take(150).ToArray());
    }

    private async Task<MatchResult> SearchCatalog(string title, TitleMetadata item, ProviderSettings provider, CancellationToken ct, bool manualLookup)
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
            works.Add(new(work, year));
        }
        return SourceMatch.Choose(works, item, false, truncated, true, manualLookup ? item.EpisodeNumber : null);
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
