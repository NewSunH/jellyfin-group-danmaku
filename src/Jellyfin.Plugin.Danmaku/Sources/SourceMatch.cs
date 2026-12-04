using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace Jellyfin.Plugin.Danmaku.Sources;

public sealed record TitleMetadata(string Title, string OriginalTitle, string? TmdbId, int? Year, bool IsMovie,
    int? Season, int? EpisodeNumber, bool MultiEpisode);

public sealed record Candidate(
    [property:JsonPropertyName("episodeId")] long EpisodeId,
    [property:JsonPropertyName("title")] string Title,
    [property:JsonPropertyName("episodeTitle")] string EpisodeTitle);
internal sealed record MatchResult(string Status, IReadOnlyList<Candidate> Preferred, IReadOnlyList<Candidate> Candidates, bool Incomplete = false);
internal readonly record struct SourceWork(JsonElement Data, int? StartYear = null, bool Catalog = false, bool TrustedTmdb = false);
internal sealed record SourcePage(IReadOnlyList<SourceWork> Works, bool Truncated);

internal static partial class SourceMatch
{
    [GeneratedRegex(@"(?:\bseason\s*|\bs)(\d{1,2})(?!\d)|第\s*(\d{1,2}|[一二三四五六七八九十]{1,3})\s*[季期]|\b(\d{1,2})(?:st|nd|rd|th)\s+season\b", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex SeasonPattern();
    [GeneratedRegex(@"(?:第\s*0*(\d+)\s*[集話话回]|(?:^|\s|S\d{1,2})E(?:P(?:ISODE)?)?\s*0*(\d+)(?!\d)|^\s*0*(\d+)(?:\s|$|[.、:：-]))", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex EpisodePattern();
    [GeneratedRegex(@"[（(\[]((?:19|20)\d{2})[）)\]]")]
    private static partial Regex YearPattern();

    // Some compatible services label each provider result, e.g. "标题(2022)【动漫】from bilibili".
    [GeneratedRegex(@"【(?<category>[^】]{1,24})】\s*from\s+(?<platform>[\w-]{1,32})\s*$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex ProviderSuffix();
    [GeneratedRegex(@"^\s*【[^】]+】\s*")]
    private static partial Regex EpisodeProviderPrefix();
    [GeneratedRegex(@"无删减版|無刪減版|删减版|刪減版|重制版|重製版|加长版|加長版|导演剪辑版|導演剪輯版|BD版|TV版|director'?s cut|extended cut", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex CutLabel();

    private static int? SeasonNumber(string raw)
    {
        if (int.TryParse(raw, out var n)) return n;
        const string digits = "零一二三四五六七八九";
        var ten = raw.IndexOf('十');
        if (ten >= 0)
        {
            var a = ten == 0 ? 1 : digits.IndexOf(raw[0]);
            var b = ten == raw.Length - 1 ? 0 : digits.IndexOf(raw[^1]);
            return a > 0 && b >= 0 ? a * 10 + b : null;
        }
        return raw.Length == 1 && digits.IndexOf(raw[0]) > 0 ? digits.IndexOf(raw[0]) : null;
    }

    private static (string Key, int? Season, int? Year) Analyze(string input)
    {
        var text = input.Normalize(NormalizationForm.FormKC);
        var season = SeasonPattern().Match(text);
        int? index = season.Success ? SeasonNumber(season.Groups.Cast<Group>().Skip(1).First(g => g.Success).Value) : null;
        var year = YearPattern().Match(text);
        int? number = year.Success ? int.Parse(year.Groups[1].Value, CultureInfo.InvariantCulture) : null;
        var key = new string(YearPattern().Replace(SeasonPattern().Replace(text, ""), "").Where(char.IsLetterOrDigit).ToArray()).ToUpperInvariant();
        return (key, index, number);
    }

    internal static bool TitleMatches(string title, TitleMetadata item)
    {
        var key = Analyze(ProviderSuffix().Replace(title, "")).Key;
        return key.Length > 0 && (key == Analyze(item.Title).Key || key == Analyze(item.OriginalTitle).Key);
    }

    internal static string Platform(Candidate candidate) => ProviderSuffix().Match(candidate.Title).Groups["platform"].Value;

    internal static bool IsMovie(JsonElement anime)
    {
        var type = Text(anime, "type").ToLowerInvariant();
        var label = Text(anime, "typeDescription");
        var category = ProviderSuffix().Match(Text(anime, "animeTitle")).Groups["category"].Value;
        return type is "movie" or "jpmovie" or "tmdbmovie"
            || label is "电影" or "電影" or "剧场版" or "劇場版" || category is "电影" or "電影" or "剧场版" or "劇場版";
    }

    internal static SourcePage EpisodePage(JsonElement root, bool trustedTmdb)
    {
        if (!root.TryGetProperty("animes", out var list) || list.ValueKind != JsonValueKind.Array)
            return new([], false);
        var truncated = root.TryGetProperty("hasMore", out var more) && more.ValueKind == JsonValueKind.True;
        return new(list.Clone().EnumerateArray().Select(a => new SourceWork(a, TrustedTmdb: trustedTmdb)).ToArray(), truncated);
    }

    internal static MatchResult Choose(IEnumerable<SourceWork> works, TitleMetadata item, bool truncated, int? requestedEpisode = null)
    {
        var candidates = new Dictionary<long,Candidate>();
        var requested = new List<Candidate>();
        var matches = new Dictionary<long,Candidate>();
        var trustedIds = new HashSet<long>();
        var identities = new Dictionary<long,(string Key, string Platform)>();
        foreach (var work in works)
        {
            var anime = work.Data;
            var catalog = work.Catalog;
            if (anime.ValueKind != JsonValueKind.Object) continue;
            string title = Text(anime, "animeTitle");
            var suffix = ProviderSuffix().Match(title);
            var candidate = Analyze(ProviderSuffix().Replace(title, ""));
            var isCorrectType = item.IsMovie == IsMovie(anime);
            bool sameWork = title.Length > 0 && (work.TrustedTmdb || TitleMatches(title, item)
                || catalog && anime.TryGetProperty("titles", out var aliases) && aliases.ValueKind == JsonValueKind.Array
                    && aliases.EnumerateArray().Any(a => TitleMatches(Text(a, "title"), item)));
            if ((item.IsMovie || item.Season is 1) && (candidate.Year ?? work.StartYear) is int year && item.Year is int expected && year != expected)
                sameWork = false;
            var seasons = new Dictionary<string, int>();
            if (catalog && anime.TryGetProperty("seasons", out var seasonRows) && seasonRows.ValueKind == JsonValueKind.Array)
                foreach (var s in seasonRows.EnumerateArray())
                    if (Analyze(Text(s, "name")).Season is int index) seasons[Text(s, "id")] = index;
            if (!anime.TryGetProperty("episodes", out var eps) || eps.ValueKind != JsonValueKind.Array) continue;
            foreach (var ep in eps.EnumerateArray())
            {
                if (ep.ValueKind != JsonValueKind.Object || !long.TryParse(Text(ep, "episodeId"), out var id) || id <= 0) continue;
                var epTitle = Text(ep, "episodeTitle");
                var row = new Candidate(id, title, epTitle);
                if (candidates.TryAdd(id, row) && requestedEpisode.HasValue
                    && int.TryParse(Text(ep, "episodeNumber"), out var indexNumber) && indexNumber == requestedEpisode)
                    requested.Add(row);
                if (!sameWork || !isCorrectType || item.MultiEpisode) continue;
                var rawNumber = Text(ep, "episodeNumber");
                // Catalog entries use labels such as S1, C1 and 1.5 for extras.
                if (catalog && rawNumber.Length > 0 && (!int.TryParse(rawNumber, NumberStyles.None, CultureInfo.InvariantCulture, out var n) || n < 1)) continue;
                if (!item.IsMovie)
                {
                    var season = candidate.Season ?? Analyze(epTitle).Season;
                    var seasonId = Text(ep, "seasonId");
                    if (catalog && seasonId.Length > 0)
                    {
                        if (!seasons.TryGetValue(seasonId, out var index)) continue;
                        season = index;
                    }
                    // TMDB's television ID covers every season. Never map e.g. S02E01
                    // to an unlabelled S01E01 or use an array index as an episode number.
                    if (item.Season is not > 0 || (season ?? 1) != item.Season || item.EpisodeNumber is not > 0) continue;
                    if (!int.TryParse(rawNumber, out var number))
                    {
                        var parsed = EpisodePattern().Match(epTitle);
                        if (!parsed.Success || !int.TryParse(parsed.Groups.Cast<Group>().Skip(1).First(g => g.Success).Value, out number)) continue;
                    }
                    if (number != item.EpisodeNumber) continue;
                }
                matches.TryAdd(id, row);
                if (work.TrustedTmdb) trustedIds.Add(id);
                if (suffix.Success && candidate.Year.HasValue)
                {
                    // Different providers frequently carry the same episode. Multiple versions at the
                    // same provider remain ambiguous. For films also distinguish language/cut labels.
                    var edition = item.IsMovie ? Analyze(EpisodeProviderPrefix().Replace(epTitle, "")).Key : CutLabel().Match(epTitle).Value.ToUpperInvariant();
                    var titleKey = TitleMatches(title, item) ? Analyze(item.Title).Key : candidate.Key;
                    identities.TryAdd(id, ($"{titleKey}/{candidate.Year}/{item.Season}/{item.EpisodeNumber}/{edition}",
                        suffix.Groups["platform"].Value.ToLowerInvariant()));
                }
            }
        }
        // A verified official TMDB result disambiguates less specific name searches.
        if (trustedIds.Count > 0)
            foreach (var id in matches.Keys.Where(id => !trustedIds.Contains(id)).ToArray())
            {
                matches.Remove(id);
                identities.Remove(id);
            }
        var sameAcrossProviders = matches.Count > 1 && identities.Count == matches.Count
            && identities.Values.Select(i => i.Key).Distinct().Count() == 1
            && identities.Values.Select(i => i.Platform).Distinct().Count() == matches.Count;
        var status = matches.Count == 0 ? "unmatched" : !truncated && (matches.Count == 1 || sameAcrossProviders) ? "matched" : "ambiguous";
        return new(status, status == "matched" ? matches.Values.Take(3).ToArray() : [],
            requested.Concat(candidates.Values).DistinctBy(c => c.EpisodeId).Take(150).ToArray());
    }

    internal static string Text(JsonElement obj, string name) => obj.ValueKind == JsonValueKind.Object && obj.TryGetProperty(name, out var v)
        && v.ValueKind is JsonValueKind.String or JsonValueKind.Number ? v.ToString() : "";
}
